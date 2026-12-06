import { GoogleGenAI, ThinkingLevel, type GenerateContentResponse } from '@google/genai';
import {
  API_TIMEOUT_MS,
  GEMINI_SUMMARY_MODEL,
  MAX_TRANSIENT_RETRIES,
} from './constants';
import {
  buildQuestionUserPrompt,
  buildSummaryUserPrompt,
  QA_RESPONSE_SCHEMA,
  QA_SYSTEM_INSTRUCTION,
  SUMMARY_RESPONSE_SCHEMA,
  SUMMARIZER_SYSTEM_INSTRUCTION,
} from './summarizer-prompts';
import { parseAndValidateAnswer, parseAndValidateSummary } from './summary-schema';
import type {
  DocumentInspectionMetadata,
  DocumentSummary,
  GroundedAnswer,
  SummaryDepth,
} from './types';

export class GeminiServiceError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryable: boolean;
  readonly recoveryHint: string;

  constructor(options: {
    code: string;
    message: string;
    status: number;
    retryable: boolean;
    recoveryHint: string;
  }) {
    super(options.message);
    this.name = 'GeminiServiceError';
    this.code = options.code;
    this.status = options.status;
    this.retryable = options.retryable;
    this.recoveryHint = options.recoveryHint;
  }
}

function getServerAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new GeminiServiceError({
      code: 'API_KEY_MISSING',
      message: 'The document analysis service is not configured yet.',
      status: 503,
      retryable: false,
      recoveryHint:
        'Configure GEMINI_API_KEY in your environment secrets and try again.',
    });
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function classifyUpstreamError(error: unknown): GeminiServiceError {
  if (error instanceof GeminiServiceError) {
    return error;
  }

  if (error instanceof Error && error.name === 'AbortError') {
    return new GeminiServiceError({
      code: 'REQUEST_TIMEOUT',
      message: 'Document processing timed out before a response completed.',
      status: 504,
      retryable: true,
      recoveryHint:
        'Try again, choose "Brief" depth, or split very large documents into smaller parts.',
    });
  }

  const rawMessage = error instanceof Error ? error.message : String(error);
  const statusMatch = rawMessage.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
  const statusCode = statusMatch ? Number.parseInt(statusMatch[1], 10) : 502;
  const lower = rawMessage.toLowerCase();

  if (statusCode === 403 || lower.includes('permission_denied') || lower.includes('api_key_invalid')) {
    return new GeminiServiceError({
      code: 'UPSTREAM_AUTH_ERROR',
      message: 'Unable to authorize the document analysis request.',
      status: 502,
      retryable: false,
      recoveryHint: 'Verify the configured Gemini API key in Settings > Secrets.',
    });
  }

  if (statusCode === 429 || lower.includes('resource_exhausted') || lower.includes('rate limit')) {
    return new GeminiServiceError({
      code: 'UPSTREAM_RATE_LIMIT',
      message: 'The AI service is currently busy or rate-limited.',
      status: 429,
      retryable: true,
      recoveryHint: 'Wait a few seconds and retry your document.',
    });
  }

  if (statusCode === 400 || lower.includes('invalid_argument')) {
    return new GeminiServiceError({
      code: 'UNPROCESSABLE_DOCUMENT',
      message: 'The AI service could not read this document format or structure.',
      status: 422,
      retryable: false,
      recoveryHint:
        'Re-export the file as a standard PDF or verify that it is not damaged.',
    });
  }

  const transient =
    statusCode === 500 ||
    statusCode === 502 ||
    statusCode === 503 ||
    statusCode === 504 ||
    lower.includes('fetch failed') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout');

  return new GeminiServiceError({
    code: transient ? 'UPSTREAM_TRANSIENT_ERROR' : 'UPSTREAM_ERROR',
    message: transient
      ? 'A temporary service interruption occurred while analyzing the document.'
      : 'Document analysis could not be completed at this time.',
    status: transient ? 503 : 502,
    retryable: transient,
    recoveryHint: 'Please try again in a moment.',
  });
}

function abortableSleep(delayMs: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error('Cancelled');
      err.name = 'AbortError';
      reject(err);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    const onAbort = () => {
      clearTimeout(timer);
      const err = new Error('Cancelled');
      err.name = 'AbortError';
      reject(err);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function withTimeoutAndRetries<T>(
  operation: () => Promise<T>,
  signal?: AbortSignal,
  options?: { timeoutMs?: number; maxRetries?: number; baseDelayMs?: number }
): Promise<T> {
  const timeoutMs = options?.timeoutMs ?? API_TIMEOUT_MS;
  const maxRetries = options?.maxRetries ?? MAX_TRANSIENT_RETRIES;
  const baseDelayMs = options?.baseDelayMs ?? 600;
  let attempt = 0;

  while (true) {
    if (signal?.aborted) {
      throw new GeminiServiceError({
        code: 'REQUEST_CANCELLED',
        message: 'Processing was cancelled.',
        status: 499,
        retryable: false,
        recoveryHint: 'Select Summarize Document whenever you are ready to run again.',
      });
    }

    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let onSignalAbort: (() => void) | undefined;
    try {
      const result = await Promise.race<T>([
        operation(),
        new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => {
            const err = new Error('Operation timed out');
            err.name = 'AbortError';
            reject(err);
          }, timeoutMs);
          if (signal) {
            onSignalAbort = () => {
              if (timeoutId) clearTimeout(timeoutId);
              reject(
                new GeminiServiceError({
                  code: 'REQUEST_CANCELLED',
                  message: 'Processing was cancelled.',
                  status: 499,
                  retryable: false,
                  recoveryHint: 'Select Summarize Document whenever you are ready to run again.',
                })
              );
            };
            signal.addEventListener('abort', onSignalAbort, { once: true });
          }
        }),
      ]);
      if (timeoutId) clearTimeout(timeoutId);
      if (signal && onSignalAbort) signal.removeEventListener('abort', onSignalAbort);
      return result;
    } catch (error) {
      if (timeoutId) clearTimeout(timeoutId);
      if (signal && onSignalAbort) signal.removeEventListener('abort', onSignalAbort);
      const classified = classifyUpstreamError(error);
      const canRetry =
        classified.retryable &&
        attempt < maxRetries &&
        !signal?.aborted;

      if (!canRetry) {
        throw classified;
      }

      attempt += 1;
      const delayMs = Math.min(3_500, baseDelayMs * 2 ** (attempt - 1));
      try {
        await abortableSleep(delayMs, signal);
      } catch {
        throw new GeminiServiceError({
          code: 'REQUEST_CANCELLED',
          message: 'Processing was cancelled.',
          status: 499,
          retryable: false,
          recoveryHint: 'Select Summarize Document whenever you are ready to run again.',
        });
      }
    }
  }
}

type GeminiClientLike = {
  models: Pick<GoogleGenAI['models'], 'generateContent'>;
};

export async function summarizeDocumentWithGemini(params: {
  bytes: Uint8Array;
  metadata: DocumentInspectionMetadata;
  depth: SummaryDepth;
  focusNote?: string;
  signal?: AbortSignal;
  client?: GeminiClientLike;
}): Promise<DocumentSummary> {
  const ai = params.client ?? getServerAiClient();
  const base64Data = Buffer.from(params.bytes).toString('base64');
  const prompt = buildSummaryUserPrompt(
    params.metadata,
    params.depth,
    params.focusNote
  );

  const thinkingLevel =
    params.depth === 'brief' ? ThinkingLevel.LOW : ThinkingLevel.MEDIUM;

  const response: GenerateContentResponse = await withTimeoutAndRetries(
    () =>
      ai.models.generateContent({
        model: GEMINI_SUMMARY_MODEL,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: params.metadata.mimeType,
                data: base64Data,
              },
            },
            {
              text: prompt,
            },
          ],
        },
        config: {
          systemInstruction: SUMMARIZER_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema: SUMMARY_RESPONSE_SCHEMA,
          thinkingConfig: { thinkingLevel },
        },
      }),
    params.signal
  );

  const parsed = parseAndValidateSummary(response.text ?? '');
  if (!parsed.ok) {
    throw new GeminiServiceError({
      code: 'INVALID_AI_OUTPUT',
      message: parsed.error,
      status: 502,
      retryable: true,
      recoveryHint: 'Retry summarization; if the issue persists, try a different summary depth.',
    });
  }

  return parsed.data;
}

export async function askDocumentWithGemini(params: {
  bytes: Uint8Array;
  metadata: DocumentInspectionMetadata;
  question: string;
  signal?: AbortSignal;
  client?: GeminiClientLike;
}): Promise<GroundedAnswer> {
  const ai = params.client ?? getServerAiClient();
  const base64Data = Buffer.from(params.bytes).toString('base64');
  const prompt = buildQuestionUserPrompt(params.question);

  const response: GenerateContentResponse = await withTimeoutAndRetries(
    () =>
      ai.models.generateContent({
        model: GEMINI_SUMMARY_MODEL,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: params.metadata.mimeType,
                data: base64Data,
              },
            },
            {
              text: prompt,
            },
          ],
        },
        config: {
          systemInstruction: QA_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema: QA_RESPONSE_SCHEMA,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      }),
    params.signal
  );

  const parsed = parseAndValidateAnswer(response.text ?? '');
  if (!parsed.ok) {
    throw new GeminiServiceError({
      code: 'INVALID_AI_OUTPUT',
      message: parsed.error,
      status: 502,
      retryable: true,
      recoveryHint: 'Try rephrasing your question and submit again.',
    });
  }

  return parsed.data;
}
