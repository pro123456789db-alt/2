import test from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { POST as summarizePost } from '../app/api/summarize/route';
import { GET as askGet, POST as askPost } from '../app/api/ask/route';
import { computeContentHash, SessionSummaryCache } from '../lib/client-cache';
import { MAX_FILE_SIZE_BYTES, MAX_QUESTION_LENGTH } from '../lib/constants';
import { validateDocumentBuffer } from '../lib/document-validator';
import { formatSummaryAsMarkdown } from '../lib/export-utils';
import {
  askDocumentWithGemini,
  GeminiServiceError,
  summarizeDocumentWithGemini,
  withTimeoutAndRetries,
} from '../lib/gemini-server';
import {
  apiRateLimiter,
  getClientIdentifier,
  SlidingWindowRateLimiter,
} from '../lib/rate-limit';
import { buildValidPdfBytes } from '../lib/sample-pdfs';
import { parseAndValidateAnswer, parseAndValidateSummary } from '../lib/summary-schema';
import type {
  DocumentInspectionMetadata,
  DocumentSummary,
  SummarizeSuccessResponse,
} from '../lib/types';

test('detects embedded /JavaScript and /Launch actions in PDFs and warns transparently', () => {
  const jsPdf = new TextEncoder().encode(
    '%PDF-1.7\n' +
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >>\nendobj\n' +
      '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n' +
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> >>\nendobj\n' +
      '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n' +
      'trailer\n<< /Root 1 0 R >>\n%%EOF\n'
  );
  const res = validateDocumentBuffer(jsPdf, 'interactive_form.pdf');
  assert.equal(res.valid, true);
  if (res.valid) {
    assert.ok(
      res.metadata.warnings.some((w) => /script or launch actions/i.test(w))
    );
  }
});

test('scrubs secret-like tokens and unsafe URL schemes from AI output and escapes HTML in Markdown export', () => {
  const fakeKey = 'AIzaSyA1234567890abcdefghij1234567890ab';
  const rawSummary = JSON.stringify({
    documentTitle: '<script>alert(1)</script> Security Brief',
    documentType: 'Audit',
    executiveSummary: `Leaked token ${fakeKey} and link javascript:alert(1) plus -----BEGIN RSA PRIVATE KEY-----.`,
    keyTakeaways: ['Safe data:text/html payload neutralized'],
    sections: [],
    keyDataPoints: [],
    conclusions: [],
    limitationsAndGaps: [],
    coverageStatus: 'full',
    coverageNote: 'Full read.',
    suggestedQuestions: [],
  });

  const parsed = parseAndValidateSummary(rawSummary);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.doesNotMatch(parsed.data.executiveSummary, /AIzaSy/);
    assert.match(parsed.data.executiveSummary, /\[redacted-key\]/);
    assert.doesNotMatch(parsed.data.executiveSummary, /javascript:/i);
    assert.doesNotMatch(parsed.data.keyTakeaways[0] ?? '', /data:/i);

    const meta: DocumentInspectionMetadata = {
      sanitizedFilename: 'brief.pdf',
      extension: '.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1024,
      pdfVersion: '1.7',
      estimatedPageCount: 1,
      hasEmbeddedTextLayer: true,
      isLikelyScanned: false,
      warnings: [],
    };
    const md = formatSummaryAsMarkdown(
      parsed.data as DocumentSummary,
      meta,
      'brief'
    );
    assert.doesNotMatch(md, /<script>/i);
    assert.match(md, /&lt;script&gt;/i);
  }

  const qa = parseAndValidateAnswer(
    JSON.stringify({
      answer: `Check javascript:void(0) and ${fakeKey}`,
      citations: ['Page 1'],
      notFoundInDocument: false,
      confidenceNote: 'Direct quote.',
    })
  );
  assert.equal(qa.ok, true);
  if (qa.ok) {
    assert.doesNotMatch(qa.data.answer, /javascript:|AIzaSy/i);
  }
});

test('summary and answer parsers handle malformed payloads, fallbacks, array filtering, and coverage statuses', () => {
  assert.equal(parseAndValidateSummary('').ok, false);
  assert.equal(parseAndValidateSummary('[1, 2, 3]').ok, false);
  assert.equal(parseAndValidateSummary(JSON.stringify({ executiveSummary: '' })).ok, false);

  const partialRes = parseAndValidateSummary(
    JSON.stringify({
      executiveSummary: 'Grounded overview only.',
      keyTakeaways: [],
      sections: [
        null,
        { heading: '', summary: 'missing heading' },
        { heading: 'Valid Section', summary: 'Section details.', keyPoints: ['Point A', 'point a'] },
      ],
      keyDataPoints: [
        'not-an-object',
        { label: 'Missing value', value: '' },
        { label: 'Latency', value: '4.4 ms', context: '10 MB PDF' },
      ],
      coverageStatus: 'partial',
    })
  );
  assert.equal(partialRes.ok, true);
  if (partialRes.ok) {
    assert.equal(partialRes.data.documentTitle, 'Untitled Document');
    assert.equal(partialRes.data.coverageStatus, 'partial');
    assert.equal(partialRes.data.keyTakeaways.length, 1);
    assert.equal(partialRes.data.sections.length, 1);
    assert.equal(partialRes.data.sections[0].pageOrSlideRange, 'Document body');
    assert.equal(partialRes.data.sections[0].keyPoints.length, 1);
    assert.equal(partialRes.data.keyDataPoints.length, 1);
    assert.equal(partialRes.data.keyDataPoints[0].sourceReference, 'Source document');
  }

  assert.equal(parseAndValidateAnswer('').ok, false);
  assert.equal(parseAndValidateAnswer('not json').ok, false);
  assert.equal(parseAndValidateAnswer('[]').ok, false);
  assert.equal(parseAndValidateAnswer(JSON.stringify({ answer: '' })).ok, false);
});

test('withTimeoutAndRetries retries transient 503/429 errors, skips non-retryable 400/403/502, enforces timeout, and aborts immediately', async () => {
  // 1. Retries transient 503 and succeeds on attempt 3
  let attempts = 0;
  const okResult = await withTimeoutAndRetries(
    async () => {
      attempts += 1;
      if (attempts < 3) {
        throw new Error('503 Service Unavailable');
      }
      return 'recovered';
    },
    undefined,
    { timeoutMs: 2000, maxRetries: 2, baseDelayMs: 5 }
  );
  assert.equal(okResult, 'recovered');
  assert.equal(attempts, 3);

  // 2. Retries 429 rate-limit once then throws UPSTREAM_RATE_LIMIT
  let rateLimitAttempts = 0;
  await assert.rejects(
    () =>
      withTimeoutAndRetries(
        async () => {
          rateLimitAttempts += 1;
          throw new Error('429 RESOURCE_EXHAUSTED');
        },
        undefined,
        { timeoutMs: 2000, maxRetries: 1, baseDelayMs: 5 }
      ),
    (err: unknown) =>
      err instanceof GeminiServiceError &&
      err.code === 'UPSTREAM_RATE_LIMIT' &&
      err.status === 429 &&
      err.retryable
  );
  assert.equal(rateLimitAttempts, 2);

  // 3. Does NOT retry non-retryable 400 invalid argument or 403 permission denied
  let badArgAttempts = 0;
  await assert.rejects(
    () =>
      withTimeoutAndRetries(
        async () => {
          badArgAttempts += 1;
          throw new Error('400 INVALID_ARGUMENT');
        },
        undefined,
        { timeoutMs: 2000, maxRetries: 2, baseDelayMs: 5 }
      ),
    (err: unknown) =>
      err instanceof GeminiServiceError &&
      err.code === 'UNPROCESSABLE_DOCUMENT' &&
      err.status === 422 &&
      !err.retryable
  );
  assert.equal(badArgAttempts, 1);

  let authAttempts = 0;
  await assert.rejects(
    () =>
      withTimeoutAndRetries(
        async () => {
          authAttempts += 1;
          throw new Error('403 PERMISSION_DENIED');
        },
        undefined,
        { timeoutMs: 2000, maxRetries: 2, baseDelayMs: 5 }
      ),
    (err: unknown) =>
      err instanceof GeminiServiceError &&
      err.code === 'UPSTREAM_AUTH_ERROR' &&
      !err.retryable
  );
  assert.equal(authAttempts, 1);

  // 4. Non-transient unknown 404 maps to UPSTREAM_ERROR
  await assert.rejects(
    () =>
      withTimeoutAndRetries(
        async () => {
          throw new Error('404 model not found');
        },
        undefined,
        { timeoutMs: 2000, maxRetries: 1, baseDelayMs: 5 }
      ),
    (err: unknown) =>
      err instanceof GeminiServiceError &&
      err.code === 'UPSTREAM_ERROR' &&
      !err.retryable
  );

  // 5. Enforces timeout
  await assert.rejects(
    () =>
      withTimeoutAndRetries(
        () => new Promise((resolve) => setTimeout(resolve, 250)),
        undefined,
        { timeoutMs: 25, maxRetries: 0, baseDelayMs: 5 }
      ),
    (err: unknown) =>
      err instanceof GeminiServiceError && err.code === 'REQUEST_TIMEOUT'
  );

  // 6. Pre-aborted signal rejects immediately
  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(
    () => withTimeoutAndRetries(async () => 'never', preAborted.signal),
    (err: unknown) =>
      err instanceof GeminiServiceError && err.code === 'REQUEST_CANCELLED'
  );

  // 7. In-flight abort cancels active operation immediately
  const inFlightController = new AbortController();
  setTimeout(() => inFlightController.abort(), 15);
  await assert.rejects(
    () =>
      withTimeoutAndRetries(
        () => new Promise((resolve) => setTimeout(resolve, 500)),
        inFlightController.signal,
        { timeoutMs: 2000, maxRetries: 0 }
      ),
    (err: unknown) =>
      err instanceof GeminiServiceError && err.code === 'REQUEST_CANCELLED'
  );

  // 8. Aborts immediately during retry backoff sleep
  const controller = new AbortController();
  let failOnce = 0;
  const t0 = performance.now();
  setTimeout(() => controller.abort(), 15);
  await assert.rejects(
    () =>
      withTimeoutAndRetries(
        async () => {
          failOnce += 1;
          throw new Error('503 transient failure');
        },
        controller.signal,
        { timeoutMs: 2000, maxRetries: 2, baseDelayMs: 1000 }
      ),
    (err: unknown) =>
      err instanceof GeminiServiceError && err.code === 'REQUEST_CANCELLED'
  );
  const elapsed = performance.now() - t0;
  assert.equal(failOnce, 1);
  assert.ok(elapsed < 250, `Expected immediate abort (<250ms), got ${elapsed.toFixed(1)}ms`);
});

test('summarizeDocumentWithGemini and askDocumentWithGemini validate payloads, handle malformed AI output, and require API key', async () => {
  const bytes = buildValidPdfBytes('Unit Test Brief', [
    { heading: 'Summary', paragraphs: ['Throughput increased by 42% in Q2.'] },
  ]);
  const meta: DocumentInspectionMetadata = {
    sanitizedFilename: 'unit_brief.pdf',
    extension: '.pdf',
    mimeType: 'application/pdf',
    sizeBytes: bytes.byteLength,
    pdfVersion: '1.4',
    estimatedPageCount: 1,
    hasEmbeddedTextLayer: true,
    isLikelyScanned: false,
    warnings: [],
  };

  // Missing API key when no client is injected
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = '';
  try {
    await assert.rejects(
      () =>
        summarizeDocumentWithGemini({
          bytes,
          metadata: meta,
          depth: 'brief',
        }),
      (err: unknown) =>
        err instanceof GeminiServiceError &&
        err.code === 'API_KEY_MISSING' &&
        err.status === 503
    );
  } finally {
    if (prevKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = prevKey;
    }
  }

  // Successful summarization via injected client
  const validSummaryClient = {
    models: {
      generateContent: async () =>
        ({
          text: JSON.stringify({
            documentTitle: 'Unit Test Brief',
            documentType: 'Technical Memo',
            executiveSummary: 'Throughput increased by 42% in Q2.',
            keyTakeaways: ['Throughput increased by 42% in Q2 (Page 1).'],
            sections: [
              {
                heading: 'Summary',
                pageOrSlideRange: 'Page 1',
                summary: 'Reports Q2 throughput gain.',
                keyPoints: ['42% gain'],
              },
            ],
            keyDataPoints: [
              {
                label: 'Throughput Gain',
                value: '42%',
                context: 'Q2 benchmark',
                sourceReference: 'Page 1',
              },
            ],
            conclusions: ['Optimization succeeded.'],
            limitationsAndGaps: [],
            coverageStatus: 'full',
            coverageNote: 'All pages read.',
            suggestedQuestions: ['What was the Q2 throughput gain?'],
          }),
        }) as never,
    },
  };

  const briefSummary = await summarizeDocumentWithGemini({
    bytes,
    metadata: meta,
    depth: 'brief',
    focusNote: 'metrics',
    client: validSummaryClient,
  });
  assert.equal(briefSummary.documentTitle, 'Unit Test Brief');
  assert.equal(briefSummary.keyDataPoints[0].value, '42%');

  const standardSummary = await summarizeDocumentWithGemini({
    bytes,
    metadata: meta,
    depth: 'standard',
    client: validSummaryClient,
  });
  assert.equal(standardSummary.coverageStatus, 'full');

  // Malformed AI output throws INVALID_AI_OUTPUT
  const brokenClient = {
    models: {
      generateContent: async () => ({ text: '{bad-json' }) as never,
    },
  };
  await assert.rejects(
    () =>
      summarizeDocumentWithGemini({
        bytes,
        metadata: meta,
        depth: 'detailed',
        client: brokenClient,
      }),
    (err: unknown) =>
      err instanceof GeminiServiceError && err.code === 'INVALID_AI_OUTPUT'
  );

  // Grounded Q&A success + malformed failure
  const qaClient = {
    models: {
      generateContent: async () =>
        ({
          text: JSON.stringify({
            answer: 'Throughput increased by 42% in Q2.',
            citations: ['Page 1'],
            notFoundInDocument: false,
            confidenceNote: 'Directly stated on Page 1.',
          }),
        }) as never,
    },
  };
  const answer = await askDocumentWithGemini({
    bytes,
    metadata: meta,
    question: 'What was the throughput gain?',
    client: qaClient,
  });
  assert.match(answer.answer, /42%/);
  assert.equal(answer.notFoundInDocument, false);

  await assert.rejects(
    () =>
      askDocumentWithGemini({
        bytes,
        metadata: meta,
        question: 'What was the throughput gain?',
        client: brokenClient,
      }),
    (err: unknown) =>
      err instanceof GeminiServiceError && err.code === 'INVALID_AI_OUTPUT'
  );
});

test('SessionSummaryCache refreshes existing keys and computes identical hashes for subarray views', async () => {
  const cache = new SessionSummaryCache();
  const dummy = {
    ok: true,
    summary: {} as DocumentSummary,
    metadata: {} as DocumentInspectionMetadata,
    processingMs: 10,
    depth: 'standard',
    model: 'gemini-4-hydrogen',
  } satisfies SummarizeSuccessResponse;

  cache.set('k1', dummy);
  cache.set('k2', dummy);
  // Overwrite existing key to exercise delete-and-reinsert branch
  cache.set('k1', { ...dummy, processingMs: 20 });
  assert.equal(cache.size, 2);
  assert.equal(cache.get('k1')?.processingMs, 20);
  cache.clear();
  assert.equal(cache.size, 0);

  // Verify sliced Uint8Array subarray produces same SHA-256 as standalone buffer
  const backing = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]);
  const sub = backing.subarray(2, 6);
  const standalone = new Uint8Array([2, 3, 4, 5]);
  assert.equal(await computeContentHash(sub), await computeContentHash(standalone));
});

test('rate limiter validates IP headers strictly and enforces global ceiling against spoofed IP rotation', () => {
  assert.equal(
    getClientIdentifier(new Headers({ 'x-forwarded-for': '203.0.113.42, 10.0.0.1' })),
    '203.0.113.42'
  );
  assert.equal(
    getClientIdentifier(new Headers({ 'x-forwarded-for': 'not-an-ip-spoof-token' })),
    'untrusted-client'
  );
  assert.equal(
    getClientIdentifier(new Headers({ 'x-real-ip': '2001:db8::1' })),
    '2001:db8::1'
  );

  // Global ceiling blocks even when every request spoofs a different IP
  const limiter = new SlidingWindowRateLimiter({
    windowMs: 60_000,
    maxRequests: 5,
    maxGlobalRequests: 4,
  });
  const t0 = 5_000_000;
  for (let i = 0; i < 4; i++) {
    assert.equal(limiter.check(`198.51.100.${i}`, t0 + i).allowed, true);
  }
  const fifth = limiter.check('198.51.100.99', t0 + 50);
  assert.equal(fifth.allowed, false);
  assert.ok(fifth.retryAfterSeconds >= 1);
});

test('API routes validate all error paths (/api/summarize and /api/ask): 400, 405, 413, 415, 422, 429', async () => {
  apiRateLimiter.clear();

  // /api/ask GET -> 405
  assert.equal((await askGet()).status, 405);

  // /api/ask non-multipart -> 415
  const askJsonReq = new NextRequest('http://localhost:3000/api/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.11' },
    body: '{}',
  });
  assert.equal((await askPost(askJsonReq)).status, 415);

  // /api/ask malformed multipart -> 400
  const askBadForm = new NextRequest('http://localhost:3000/api/ask', {
    method: 'POST',
    headers: { 'content-type': 'multipart/form-data; boundary=broken', 'x-forwarded-for': '203.0.113.12' },
    body: 'not-valid-multipart',
  });
  assert.equal((await askPost(askBadForm)).status, 400);

  // /api/ask missing file -> 400
  const askNoFileForm = new FormData();
  askNoFileForm.append('question', 'What is the summary?');
  const askNoFileReq = new NextRequest('http://localhost:3000/api/ask', {
    method: 'POST',
    headers: { 'x-forwarded-for': '203.0.113.13' },
    body: askNoFileForm,
  });
  assert.equal((await askPost(askNoFileReq)).status, 400);

  // /api/ask short question (<3 chars) -> 400
  const validPdfBytes = buildValidPdfBytes('Ask Test', [
    { heading: 'Section 1', paragraphs: ['Details inside PDF.'] },
  ]);
  const validFile = new File([validPdfBytes], 'ask.pdf', { type: 'application/pdf' });

  const askShortForm = new FormData();
  askShortForm.append('file', validFile);
  askShortForm.append('question', 'hi');
  const askShortReq = new NextRequest('http://localhost:3000/api/ask', {
    method: 'POST',
    headers: { 'x-forwarded-for': '203.0.113.14' },
    body: askShortForm,
  });
  assert.equal((await askPost(askShortReq)).status, 400);

  // /api/ask overly long question -> 400
  const askLongForm = new FormData();
  askLongForm.append('file', validFile);
  askLongForm.append('question', 'Q'.repeat(MAX_QUESTION_LENGTH + 10));
  const askLongReq = new NextRequest('http://localhost:3000/api/ask', {
    method: 'POST',
    headers: { 'x-forwarded-for': '203.0.113.15' },
    body: askLongForm,
  });
  assert.equal((await askPost(askLongReq)).status, 400);

  // /api/ask invalid PDF signature -> 422
  const spoofedFile = new File([new TextEncoder().encode('<html>spoof</html>')], 'spoof.pdf', {
    type: 'application/pdf',
  });
  const askSpoofForm = new FormData();
  askSpoofForm.append('file', spoofedFile);
  askSpoofForm.append('question', 'What does this document say?');
  const askSpoofReq = new NextRequest('http://localhost:3000/api/ask', {
    method: 'POST',
    headers: { 'x-forwarded-for': '203.0.113.16' },
    body: askSpoofForm,
  });
  assert.equal((await askPost(askSpoofReq)).status, 422);

  // /api/summarize malformed multipart -> 400
  const sumBadForm = new NextRequest('http://localhost:3000/api/summarize', {
    method: 'POST',
    headers: { 'content-type': 'multipart/form-data; boundary=broken', 'x-forwarded-for': '203.0.113.17' },
    body: 'broken-body',
  });
  assert.equal((await summarizePost(sumBadForm)).status, 400);

  // /api/summarize missing file -> 400
  const sumNoFile = new FormData();
  sumNoFile.append('depth', 'brief');
  const sumNoFileReq = new NextRequest('http://localhost:3000/api/summarize', {
    method: 'POST',
    headers: { 'x-forwarded-for': '203.0.113.18' },
    body: sumNoFile,
  });
  assert.equal((await summarizePost(sumNoFileReq)).status, 400);

  // /api/summarize oversized actual file buffer -> 413
  const hugeFile = new File([new Uint8Array(MAX_FILE_SIZE_BYTES + 10)], 'huge.pdf', {
    type: 'application/pdf',
  });
  const sumHugeForm = new FormData();
  sumHugeForm.append('file', hugeFile);
  const sumHugeReq = new NextRequest('http://localhost:3000/api/summarize', {
    method: 'POST',
    headers: { 'x-forwarded-for': '203.0.113.19' },
    body: sumHugeForm,
  });
  assert.equal((await summarizePost(sumHugeReq)).status, 413);

  // Oversized Content-Length header early rejection -> 413
  const hugeReq = new NextRequest('http://localhost:3000/api/summarize', {
    method: 'POST',
    headers: {
      'content-type': 'multipart/form-data; boundary=---test',
      'content-length': String(25 * 1024 * 1024),
      'x-forwarded-for': '203.0.113.88',
    },
  });
  assert.equal((await summarizePost(hugeReq)).status, 413);

  const hugeAskReq = new NextRequest('http://localhost:3000/api/ask', {
    method: 'POST',
    headers: {
      'content-type': 'multipart/form-data; boundary=---test',
      'content-length': String(25 * 1024 * 1024),
      'x-forwarded-for': '203.0.113.89',
    },
  });
  assert.equal((await askPost(hugeAskReq)).status, 413);

  // Trigger 429 on /api/summarize and /api/ask after 12 requests from same IP
  apiRateLimiter.clear();
  let lastStatus = 200;
  let retryAfter: string | null = null;
  for (let i = 0; i < 13; i++) {
    const req = new NextRequest('http://localhost:3000/api/summarize', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '203.0.113.90',
      },
      body: '{}',
    });
    const res = await summarizePost(req);
    lastStatus = res.status;
    retryAfter = res.headers.get('retry-after');
  }
  assert.equal(lastStatus, 429);
  assert.ok(Number(retryAfter) >= 1);

  apiRateLimiter.clear();
  let lastAskStatus = 200;
  for (let i = 0; i < 13; i++) {
    const req = new NextRequest('http://localhost:3000/api/ask', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '203.0.113.91',
      },
      body: '{}',
    });
    lastAskStatus = (await askPost(req)).status;
  }
  assert.equal(lastAskStatus, 429);
  apiRateLimiter.clear();
});

test('performance regression guard: 10 MB / 140-page PDF validates in under 50 ms', () => {
  const base = buildValidPdfBytes(
    'Large Perf Fixture',
    Array.from({ length: 140 }, (_, i) => ({
      heading: `Section ${i + 1}`,
      paragraphs: ['Measured engineering benchmark fixture with exact figures 99.94%. '.repeat(25)],
    }))
  );
  const padText = ('% ' + 'P'.repeat(100) + '\n').repeat(95_000);
  const str = Buffer.from(base).toString('latin1');
  const idx = str.lastIndexOf('xref');
  const bigBytes = new Uint8Array(
    Buffer.from(str.slice(0, idx) + padText + str.slice(idx), 'latin1')
  );

  // Warmup
  validateDocumentBuffer(bigBytes, 'large_perf.pdf');

  const t0 = performance.now();
  const res = validateDocumentBuffer(bigBytes, 'large_perf.pdf');
  const elapsedMs = performance.now() - t0;

  assert.equal(res.valid, true);
  if (res.valid) {
    assert.equal(res.metadata.estimatedPageCount, 140);
    assert.ok(res.metadata.warnings.some((w) => /Large document/i.test(w)));
  }
  assert.ok(
    elapsedMs < 50,
    `Expected 10 MB PDF validation under 50 ms, took ${elapsedMs.toFixed(2)} ms`
  );
});

