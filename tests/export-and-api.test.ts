import test from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { GET as summarizeGet, POST as summarizePost } from '../app/api/summarize/route';
import { GET as askGet, POST as askPost } from '../app/api/ask/route';
import {
  buildSafeExportFilename,
  formatSummaryAsMarkdown,
} from '../lib/export-utils';
import { apiRateLimiter } from '../lib/rate-limit';
import { SAMPLE_DOCUMENTS } from '../lib/sample-pdfs';
import type { DocumentInspectionMetadata, DocumentSummary } from '../lib/types';

function makeFormRequest(
  url: string,
  formData: FormData,
  clientIp = '198.51.100.10'
): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    body: formData,
    headers: {
      'x-forwarded-for': clientIp,
    },
  });
}

test('API routes reject GET requests with 405 and private no-store cache headers', async () => {
  const r1 = await summarizeGet();
  assert.equal(r1.status, 405);
  assert.match(r1.headers.get('cache-control') ?? '', /no-store/i);

  const r2 = await askGet();
  assert.equal(r2.status, 405);
  assert.match(r2.headers.get('cache-control') ?? '', /no-store/i);
});

test('POST /api/summarize rejects non-multipart requests with 415', async () => {
  apiRateLimiter.clear();
  const req = new NextRequest('http://localhost:3000/api/summarize', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': '198.51.100.11',
    },
    body: JSON.stringify({ file: 'test' }),
  });

  const res = await summarizePost(req);
  assert.equal(res.status, 415);
  const body = await res.json();
  assert.equal(body.ok, false);
  assert.equal(body.code, 'UNSUPPORTED_MEDIA_TYPE');
});

test('POST /api/summarize rejects spoofed, corrupted, and encrypted PDFs safely without leaking secrets', async () => {
  apiRateLimiter.clear();

  // 1. HTML spoofed as PDF
  const spoofFd = new FormData();
  spoofFd.append(
    'file',
    new File(['<html><script>alert(1)</script></html>'], 'spoof.pdf', {
      type: 'application/pdf',
    })
  );
  const spoofRes = await summarizePost(
    makeFormRequest('http://localhost:3000/api/summarize', spoofFd, '198.51.100.12')
  );
  assert.equal(spoofRes.status, 415);
  const spoofBody = await spoofRes.json();
  assert.equal(spoofBody.code, 'INVALID_SIGNATURE');
  assert.doesNotMatch(JSON.stringify(spoofBody), /GEMINI_API_KEY|stack|node_modules/i);

  // 2. Encrypted PDF
  const encBytes = new TextEncoder().encode(
    '%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
      '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n' +
      '3 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\n' +
      'trailer\n<< /Root 1 0 R /Encrypt 4 0 R >>\n%%EOF\n'
  );
  const encFd = new FormData();
  encFd.append('file', new File([encBytes], 'locked.pdf', { type: 'application/pdf' }));
  const encRes = await summarizePost(
    makeFormRequest('http://localhost:3000/api/summarize', encFd, '198.51.100.13')
  );
  assert.equal(encRes.status, 422);
  const encBody = await encRes.json();
  assert.equal(encBody.code, 'ENCRYPTED_PDF');

  // 3. Corrupted PDF
  const corruptFd = new FormData();
  corruptFd.append(
    'file',
    new File(['%PDF-1.7\ncorrupt stream without eof'], 'corrupt.pdf', {
      type: 'application/pdf',
    })
  );
  const corruptRes = await summarizePost(
    makeFormRequest('http://localhost:3000/api/summarize', corruptFd, '198.51.100.14')
  );
  assert.equal(corruptRes.status, 422);
  const corruptBody = await corruptRes.json();
  assert.equal(corruptBody.code, 'CORRUPTED_PDF');
});

test('POST /api/ask validates question length and rejects invalid queries cleanly', async () => {
  apiRateLimiter.clear();
  const sampleBytes = SAMPLE_DOCUMENTS[0].buildBytes();
  const copy = new Uint8Array(sampleBytes.byteLength);
  copy.set(sampleBytes);

  const fd = new FormData();
  fd.append('file', new File([copy.buffer], 'sample.pdf', { type: 'application/pdf' }));
  fd.append('question', 'a');

  const res = await askPost(
    makeFormRequest('http://localhost:3000/api/ask', fd, '198.51.100.15')
  );
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.code, 'INVALID_QUESTION');
});

test('export utilities format clean Markdown tables and safe export filenames', () => {
  const summary: DocumentSummary = {
    documentTitle: 'Q4 Audit',
    documentType: 'Financial Brief',
    executiveSummary: 'Operating margin reached 18.4%.',
    keyTakeaways: ['Margin improved +2.1% YoY.'],
    sections: [
      {
        heading: 'Margins',
        pageOrSlideRange: 'Page 1',
        summary: 'Detailed breakdown.',
        keyPoints: ['Point A'],
      },
    ],
    keyDataPoints: [
      {
        label: 'Margin | Core',
        value: '18.4%',
        context: 'FY2025 Q4',
        sourceReference: 'Page 1',
      },
    ],
    conclusions: ['Maintain capital discipline.'],
    limitationsAndGaps: ['Preliminary unaudited figures.'],
    coverageStatus: 'full',
    coverageNote: 'All pages read.',
    suggestedQuestions: ['What drove margin expansion?'],
  };

  const metadata: DocumentInspectionMetadata = {
    sanitizedFilename: 'Q4 Audit (Final).pdf',
    extension: '.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 4096,
    pdfVersion: '1.4',
    estimatedPageCount: 2,
    hasEmbeddedTextLayer: true,
    isLikelyScanned: false,
    warnings: [],
  };

  const md = formatSummaryAsMarkdown(summary, metadata, 'standard');
  assert.match(md, /# Q4 Audit/);
  assert.match(md, /Margin \\\| Core/);
  assert.match(md, /## Limitations & Unverified Gaps/);
  assert.equal(
    buildSafeExportFilename('../../../Q4 Audit (Final).pdf', 'md'),
    'Q4_Audit_Final_summary.md'
  );
});
