import test from 'node:test';
import assert from 'node:assert/strict';
import { SlidingWindowRateLimiter } from '../lib/rate-limit';
import { computeContentHash, SessionSummaryCache } from '../lib/client-cache';
import type { SummarizeSuccessResponse } from '../lib/types';

test('SlidingWindowRateLimiter enforces limit, retry-after, and window reset', () => {
  const limiter = new SlidingWindowRateLimiter({
    windowMs: 10_000,
    maxRequests: 3,
    maxKeys: 5,
  });

  const t0 = 1_000_000;
  assert.equal(limiter.check('192.0.2.1', t0).allowed, true);
  assert.equal(limiter.check('192.0.2.1', t0 + 1000).allowed, true);
  const third = limiter.check('192.0.2.1', t0 + 2000);
  assert.equal(third.allowed, true);
  assert.equal(third.remaining, 0);

  const blocked = limiter.check('192.0.2.1', t0 + 3000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSeconds, 7);

  // After window expires, requests are permitted again
  const reset = limiter.check('192.0.2.1', t0 + 10_001);
  assert.equal(reset.allowed, true);
});

test('SlidingWindowRateLimiter bounds memory growth under unique client churn', () => {
  const limiter = new SlidingWindowRateLimiter({
    windowMs: 60_000,
    maxRequests: 5,
    maxKeys: 4,
  });
  const now = 2_000_000;
  for (let i = 0; i < 20; i++) {
    limiter.check(`client-${i}`, now + i);
  }
  assert.ok(limiter.trackedKeyCount <= 4);
});

test('SessionSummaryCache deduplicates by hash+depth+focus and evicts LRU beyond 5', () => {
  const cache = new SessionSummaryCache();
  const makeResponse = (title: string): SummarizeSuccessResponse => ({
    ok: true,
    processingMs: 1200,
    depth: 'standard',
    model: 'gemini-4-hydrogen',
    metadata: {
      sanitizedFilename: `${title}.pdf`,
      extension: '.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1024,
      pdfVersion: '1.4',
      estimatedPageCount: 1,
      hasEmbeddedTextLayer: true,
      isLikelyScanned: false,
      warnings: [],
    },
    summary: {
      documentTitle: title,
      documentType: 'Report',
      executiveSummary: 'Summary text',
      keyTakeaways: ['Point 1'],
      sections: [],
      keyDataPoints: [],
      conclusions: [],
      limitationsAndGaps: [],
      coverageStatus: 'full',
      coverageNote: 'Full read.',
      suggestedQuestions: [],
    },
  });

  for (let i = 1; i <= 6; i++) {
    const key = SessionSummaryCache.buildKey(`hash-${i}`, 'standard', '');
    cache.set(key, makeResponse(`Doc ${i}`));
  }

  assert.equal(cache.size, 5);
  assert.equal(
    cache.get(SessionSummaryCache.buildKey('hash-1', 'standard', '')),
    undefined
  );
  assert.equal(
    cache.get(SessionSummaryCache.buildKey('hash-6', 'standard', ''))?.summary.documentTitle,
    'Doc 6'
  );

  cache.clear();
  assert.equal(cache.size, 0);
});

test('computeContentHash returns deterministic hex digest sensitive to 1-byte change', async () => {
  const a = new TextEncoder().encode('Document A');
  const b = new TextEncoder().encode('Document B');
  const h1 = await computeContentHash(a);
  const h2 = await computeContentHash(a);
  const h3 = await computeContentHash(b);
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.ok(h1.length >= 16);
});
