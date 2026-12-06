import { NextRequest, NextResponse } from 'next/server';
import {
  GEMINI_SUMMARY_MODEL,
  MAX_FILE_SIZE_BYTES,
  MAX_FILE_SIZE_LABEL,
  MAX_FOCUS_NOTE_LENGTH,
} from '@/lib/constants';
import { validateDocumentBuffer } from '@/lib/document-validator';
import { GeminiServiceError, summarizeDocumentWithGemini } from '@/lib/gemini-server';
import { apiRateLimiter, getClientIdentifier } from '@/lib/rate-limit';
import type { ApiErrorResponse, SummarizeSuccessResponse, SummaryDepth } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PRIVATE_HEADERS = {
  'Cache-Control': 'no-store, private, max-age=0',
  Pragma: 'no-cache',
};

const VALID_DEPTHS = new Set<SummaryDepth>(['brief', 'standard', 'detailed']);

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
): Promise<NextResponse<SummarizeSuccessResponse | ApiErrorResponse>> {
  const startedAt = Date.now();

  // 1. Sliding-window rate limit check
  const clientId = getClientIdentifier(req.headers);
  const limit = apiRateLimiter.check(`summarize:${clientId}`);
  if (!limit.allowed) {
    return jsonError(
      429,
      {
        code: 'RATE_LIMITED',
        error: 'Too many summarization requests. Please wait before trying again.',
        recoveryHint: `You can submit another document in ${limit.retryAfterSeconds} seconds.`,
        retryable: true,
      },
      { 'Retry-After': String(limit.retryAfterSeconds) }
    );
  }

  // 2. Reject obviously oversized Content-Length before buffering
  const contentLengthHeader = req.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredLength = Number.parseInt(contentLengthHeader, 10);
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > MAX_FILE_SIZE_BYTES + 1024 * 1024
    ) {
      return jsonError(413, {
        code: 'FILE_TOO_LARGE',
        error: `Upload exceeds the ${MAX_FILE_SIZE_LABEL} maximum file size limit.`,
        recoveryHint: `Compress or split your file to stay under ${MAX_FILE_SIZE_LABEL}.`,
        retryable: false,
      });
    }
  }

  // 3. Parse multipart FormData safely
  const contentType = req.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('multipart/form-data')) {
    return jsonError(415, {
      code: 'UNSUPPORTED_MEDIA_TYPE',
      error: 'Requests must be sent as multipart/form-data with a document file.',
      retryable: false,
    });
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return jsonError(400, {
      code: 'MALFORMED_FORM_DATA',
      error: 'Could not read the uploaded form data.',
      recoveryHint: 'Re-select your file and try uploading again.',
      retryable: false,
    });
  }

  const uploadedEntry = formData.get('file');
  if (!(uploadedEntry instanceof File)) {
    return jsonError(400, {
      code: 'MISSING_FILE',
      error: 'No document file was provided.',
      recoveryHint: 'Select a PDF, DOCX, XLSX, or PPTX file before summarizing.',
      retryable: false,
    });
  }

  const rawDepth = String(formData.get('depth') ?? 'standard').toLowerCase() as SummaryDepth;
  const depth: SummaryDepth = VALID_DEPTHS.has(rawDepth) ? rawDepth : 'standard';

  const rawFocus = formData.get('focusNote');
  const focusNote =
    typeof rawFocus === 'string'
      ? rawFocus.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, MAX_FOCUS_NOTE_LENGTH)
      : '';

  // 4. Read file strictly in memory (never written to filesystem) and run full server-side binary validation
  let bytes: Uint8Array;
  try {
    const buffer = await uploadedEntry.arrayBuffer();
    bytes = new Uint8Array(buffer);
  } catch {
    return jsonError(400, {
      code: 'UNREADABLE_UPLOAD',
      error: 'Failed to read the uploaded file stream.',
      recoveryHint: 'Verify the file is accessible and upload again.',
      retryable: false,
    });
  }

  const validation = validateDocumentBuffer(bytes, uploadedEntry.name);
  if (!validation.valid) {
    const status =
      validation.code === 'FILE_TOO_LARGE'
        ? 413
        : validation.code === 'UNSUPPORTED_EXTENSION' ||
            validation.code === 'INVALID_SIGNATURE'
          ? 415
          : 422;

    return jsonError(status, {
      code: validation.code,
      error: validation.message,
      recoveryHint: validation.recoveryHint,
      retryable: false,
    });
  }

  // 5. Run Gemini 4 Hydrogen summarization with server-side API key, timeout, and output validation
  try {
    const summary = await summarizeDocumentWithGemini({
      bytes,
      metadata: validation.metadata,
      depth,
      focusNote: focusNote || undefined,
      signal: req.signal,
    });

    const responseBody: SummarizeSuccessResponse = {
      ok: true,
      summary,
      metadata: validation.metadata,
      processingMs: Date.now() - startedAt,
      depth,
      model: GEMINI_SUMMARY_MODEL,
    };

    return NextResponse.json(responseBody, {
      status: 200,
      headers: {
        ...PRIVATE_HEADERS,
        'X-RateLimit-Remaining': String(limit.remaining),
      },
    });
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
      error: 'An unexpected error occurred while processing the document.',
      recoveryHint: 'Please try again in a moment.',
      retryable: true,
    });
  }
}

export async function GET(): Promise<NextResponse<ApiErrorResponse>> {
  return jsonError(405, {
    code: 'METHOD_NOT_ALLOWED',
    error: 'Use POST with multipart/form-data to summarize a document.',
    retryable: false,
  });
}
