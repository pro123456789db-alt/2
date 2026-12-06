import { NextRequest, NextResponse } from 'next/server';
import {
  MAX_FILE_SIZE_BYTES,
  MAX_FILE_SIZE_LABEL,
  MAX_QUESTION_LENGTH,
} from '@/lib/constants';
import { validateDocumentBuffer } from '@/lib/document-validator';
import { askDocumentWithGemini, GeminiServiceError } from '@/lib/gemini-server';
import { apiRateLimiter, getClientIdentifier } from '@/lib/rate-limit';
import type { ApiErrorResponse, AskSuccessResponse } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PRIVATE_HEADERS = {
  'Cache-Control': 'no-store, private, max-age=0',
  Pragma: 'no-cache',
};

function jsonError(
  status: number,
  body: Omit<ApiErrorResponse, 'ok'>,
  extraHeaders?: Record<string, string>
): NextResponse<ApiErrorResponse> {
  return NextResponse.json(
    { ok: false, ...body },
    {
      status,
      headers: { ...PRIVATE_HEADERS, ...extraHeaders },
    }
  );
}

export async function POST(
  req: NextRequest
): Promise<NextResponse<AskSuccessResponse | ApiErrorResponse>> {
  const startedAt = Date.now();

  const clientId = getClientIdentifier(req.headers);
  const limit = apiRateLimiter.check(`ask:${clientId}`);
  if (!limit.allowed) {
    return jsonError(
      429,
      {
        code: 'RATE_LIMITED',
        error: 'Too many document questions in a short period. Please pause briefly.',
        recoveryHint: `Try again in ${limit.retryAfterSeconds} seconds.`,
        retryable: true,
      },
      { 'Retry-After': String(limit.retryAfterSeconds) }
    );
  }

  const contentLengthHeader = req.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredLength = Number.parseInt(contentLengthHeader, 10);
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > MAX_FILE_SIZE_BYTES + 1024 * 1024
    ) {
      return jsonError(413, {
        code: 'FILE_TOO_LARGE',
        error: `Upload exceeds the ${MAX_FILE_SIZE_LABEL} maximum size.`,
        retryable: false,
      });
    }
  }

  const contentType = req.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('multipart/form-data')) {
    return jsonError(415, {
      code: 'UNSUPPORTED_MEDIA_TYPE',
      error: 'Requests must be sent as multipart/form-data.',
      retryable: false,
    });
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return jsonError(400, {
      code: 'MALFORMED_FORM_DATA',
      error: 'Could not read the question submission.',
      retryable: false,
    });
  }

  const uploadedEntry = formData.get('file');
  if (!(uploadedEntry instanceof File)) {
    return jsonError(400, {
      code: 'MISSING_FILE',
      error: 'Attach the active document to answer grounded questions.',
      retryable: false,
    });
  }

  const rawQuestion = formData.get('question');
  const question =
    typeof rawQuestion === 'string'
      ? rawQuestion.replace(/[\u0000-\u001F\u007F]/g, ' ').trim()
      : '';

  if (question.length < 3) {
    return jsonError(400, {
      code: 'INVALID_QUESTION',
      error: 'Enter a question of at least 3 characters.',
      recoveryHint: 'Ask a specific question about facts, figures, or conclusions in the document.',
      retryable: false,
    });
  }

  if (question.length > MAX_QUESTION_LENGTH) {
    return jsonError(400, {
      code: 'QUESTION_TOO_LONG',
      error: `Questions must be ${MAX_QUESTION_LENGTH} characters or fewer.`,
      retryable: false,
    });
  }

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await uploadedEntry.arrayBuffer());
  } catch {
    return jsonError(400, {
      code: 'UNREADABLE_UPLOAD',
      error: 'Failed to read the document bytes.',
      retryable: false,
    });
  }

  const validation = validateDocumentBuffer(bytes, uploadedEntry.name);
  if (!validation.valid) {
    return jsonError(422, {
      code: validation.code,
      error: validation.message,
      recoveryHint: validation.recoveryHint,
      retryable: false,
    });
  }

  try {
    const result = await askDocumentWithGemini({
      bytes,
      metadata: validation.metadata,
      question,
      signal: req.signal,
    });

    return NextResponse.json(
      {
        ok: true,
        result,
        processingMs: Date.now() - startedAt,
      },
      {
        status: 200,
        headers: {
          ...PRIVATE_HEADERS,
          'X-RateLimit-Remaining': String(limit.remaining),
        },
      }
    );
  } catch (error) {
    if (error instanceof GeminiServiceError) {
      return jsonError(error.status === 499 ? 408 : error.status, {
        code: error.code,
        error: error.message,
        recoveryHint: error.recoveryHint,
        retryable: error.retryable,
      });
    }

    return jsonError(500, {
      code: 'INTERNAL_ERROR',
      error: 'Unable to answer your question at this time.',
      recoveryHint: 'Please try again.',
      retryable: true,
    });
  }
}

export async function GET(): Promise<NextResponse<ApiErrorResponse>> {
  return jsonError(405, {
    code: 'METHOD_NOT_ALLOWED',
    error: 'Use POST with multipart/form-data to ask a question about a document.',
    retryable: false,
  });
}
