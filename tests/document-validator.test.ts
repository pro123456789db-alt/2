import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatFileSize,
  sanitizeFilename,
  validateDocumentBuffer,
} from '../lib/document-validator';
import { MAX_FILE_SIZE_BYTES } from '../lib/constants';
import { buildValidPdfBytes, SAMPLE_DOCUMENTS } from '../lib/sample-pdfs';

/**
 * Helper to construct a minimal valid ZIP archive with explicit central directory
 * sizes so we can test valid OOXML files, spoofed ZIPs, path traversal, and zip bombs.
 */
function buildMinimalZip(
  entries: Array<{
    name: string;
    content?: string;
    declaredUncompressedSize?: number;
    declaredCompressedSize?: number;
  }>
): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes = encoder.encode(entry.content ?? '<xml/>');
    const compSize = entry.declaredCompressedSize ?? dataBytes.length;
    const uncompSize = entry.declaredUncompressedSize ?? dataBytes.length;

    const local = new Uint8Array(30 + nameBytes.length + dataBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint32(18, compSize, true);
    lv.setUint32(22, uncompSize, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(dataBytes, 30 + nameBytes.length);
    localParts.push(local);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint32(20, compSize, true);
    cv.setUint32(24, uncompSize, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    cdParts.push(cd);

    offset += local.length;
  }

  const cdSize = cdParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const totalLen = offset + cdSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of [...localParts, ...cdParts, eocd]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

test('all built-in sample PDFs pass strict binary validation', () => {
  for (const sample of SAMPLE_DOCUMENTS) {
    const bytes = sample.buildBytes();
    const res = validateDocumentBuffer(bytes, sample.filename);
    assert.equal(res.valid, true, `Sample ${sample.id} should be valid`);
    if (res.valid) {
      assert.equal(res.metadata.extension, '.pdf');
      assert.equal(res.metadata.mimeType, 'application/pdf');
      assert.equal(res.metadata.pdfVersion, '1.4');
      assert.equal(res.metadata.estimatedPageCount, sample.pageCount);
      assert.equal(res.metadata.hasEmbeddedTextLayer, true);
      assert.equal(res.metadata.isLikelyScanned, false);
    }
  }
});

test('rejects empty 0-byte files', () => {
  const res = validateDocumentBuffer(new Uint8Array(0), 'empty.pdf');
  assert.equal(res.valid, false);
  if (!res.valid) {
    assert.equal(res.code, 'EMPTY_FILE');
  }
});

test('rejects oversized files exceeding 15 MB', () => {
  const oversized = new Uint8Array(MAX_FILE_SIZE_BYTES + 1);
  oversized.set(new TextEncoder().encode('%PDF-1.4\n'), 0);
  const res = validateDocumentBuffer(oversized, 'huge.pdf');
  assert.equal(res.valid, false);
  if (!res.valid) {
    assert.equal(res.code, 'FILE_TOO_LARGE');
  }
});

test('rejects unsupported file extensions', () => {
  const bytes = new TextEncoder().encode('plain text content');
  for (const name of ['notes.txt', 'script.js', 'payload.exe', 'page.html']) {
    const res = validateDocumentBuffer(bytes, name);
    assert.equal(res.valid, false);
    if (!res.valid) {
      assert.equal(res.code, 'UNSUPPORTED_EXTENSION');
    }
  }
});

test('rejects spoofed HTML or non-PDF bytes disguised with .pdf extension', () => {
  const htmlSpoof = new TextEncoder().encode(
    '<!DOCTYPE html><html><body><script>alert(1)</script></body></html>'
  );
  const resHtml = validateDocumentBuffer(htmlSpoof, 'invoice.pdf');
  assert.equal(resHtml.valid, false);
  if (!resHtml.valid) {
    assert.equal(resHtml.code, 'INVALID_SIGNATURE');
  }

  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const resPng = validateDocumentBuffer(pngBytes, 'photo.pdf');
  assert.equal(resPng.valid, false);
  if (!resPng.valid) {
    assert.equal(resPng.code, 'INVALID_SIGNATURE');
  }
});

test('rejects corrupted or truncated PDFs missing objects or EOF', () => {
  const truncated = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>');
  const res = validateDocumentBuffer(truncated, 'broken.pdf');
  assert.equal(res.valid, false);
  if (!res.valid) {
    assert.equal(res.code, 'CORRUPTED_PDF');
  }
});

test('rejects password-protected / encrypted PDFs', () => {
  const encryptedPdf = new TextEncoder().encode(
    '%PDF-1.7\n' +
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
      '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n' +
      '3 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\n' +
      '4 0 obj\n<< /Filter /Standard /V 4 /R 4 >>\nendobj\n' +
      'trailer\n<< /Size 5 /Root 1 0 R /Encrypt 4 0 R >>\nstartxref\n100\n%%EOF\n'
  );
  const res = validateDocumentBuffer(encryptedPdf, 'confidential_locked.pdf');
  assert.equal(res.valid, false);
  if (!res.valid) {
    assert.equal(res.code, 'ENCRYPTED_PDF');
  }
});

test('rejects 0-page empty PDFs and PDFs exceeding 150 pages', () => {
  const zeroPagePdf = new TextEncoder().encode(
    '%PDF-1.4\n' +
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
      '2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n' +
      'trailer\n<< /Root 1 0 R >>\n%%EOF\n'
  );
  const resZero = validateDocumentBuffer(zeroPagePdf, 'blank_zero_pages.pdf');
  assert.equal(resZero.valid, false);
  if (!resZero.valid) {
    assert.equal(resZero.code, 'EMPTY_PDF');
  }

  const tooManyPagesPdf = new TextEncoder().encode(
    '%PDF-1.4\n' +
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
      '2 0 obj\n<< /Type /Pages /Kids [] /Count 220 >>\nendobj\n' +
      'trailer\n<< /Root 1 0 R >>\n%%EOF\n'
  );
  const resMany = validateDocumentBuffer(tooManyPagesPdf, 'encyclopedia.pdf');
  assert.equal(resMany.valid, false);
  if (!resMany.valid) {
    assert.equal(resMany.code, 'TOO_MANY_PAGES');
  }
});

test('flags image-only / scanned PDFs honestly with a user warning', () => {
  const scannedPdf = new TextEncoder().encode(
    '%PDF-1.5\n' +
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
      '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n' +
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im0 4 0 R >> >> >>\nendobj\n' +
      '4 0 obj\n<< /Type /XObject /Subtype /Image /Width 800 /Height 1000 >>\nendobj\n' +
      'trailer\n<< /Root 1 0 R >>\n%%EOF\n'
  );
  const res = validateDocumentBuffer(scannedPdf, 'scanned_receipt.pdf');
  assert.equal(res.valid, true);
  if (res.valid) {
    assert.equal(res.metadata.isLikelyScanned, true);
    assert.equal(res.metadata.warnings.length > 0, true);
  }
});

test('handles Unicode filenames and path-traversal sanitization safely', () => {
  assert.equal(
    sanitizeFilename('../../../etc/passwd'),
    'passwd'
  );
  assert.equal(
    sanitizeFilename('C:\\Users\\Alice\\..\\..\\secret<script>.pdf'),
    'secretscript.pdf'
  );
  assert.equal(
    sanitizeFilename('   ...hidden_report_2026_日本語.pdf  '),
    'hidden_report_2026_日本語.pdf'
  );

  const longName = `${'a'.repeat(220)}.pdf`;
  const sanitizedLong = sanitizeFilename(longName);
  assert.ok(sanitizedLong.length <= 160);
  assert.ok(sanitizedLong.endsWith('.pdf'));

  // Valid PDF with special characters in content
  const specialPdf = buildValidPdfBytes('Report (Q4) \\ Special', [
    { heading: 'Section 1 (Overview)', paragraphs: ['Revenue grew 14.5% to $2.4M.'] },
  ]);
  const res = validateDocumentBuffer(specialPdf, 'Résumé_Q4_2026.pdf');
  assert.equal(res.valid, true);
});

test('validates authentic OOXML (.docx, .xlsx, .pptx) and blocks spoofed ZIPs & zip bombs', () => {
  const validDocx = buildMinimalZip([
    { name: '[Content_Types].xml' },
    { name: 'word/document.xml', content: '<w:document/>' },
  ]);
  const docxRes = validateDocumentBuffer(validDocx, 'proposal.docx');
  assert.equal(docxRes.valid, true);

  const validXlsx = buildMinimalZip([
    { name: '[Content_Types].xml' },
    { name: 'xl/workbook.xml', content: '<workbook/>' },
  ]);
  assert.equal(validateDocumentBuffer(validXlsx, 'budget.xlsx').valid, true);

  const validPptx = buildMinimalZip([
    { name: '[Content_Types].xml' },
    { name: 'ppt/presentation.xml', content: '<presentation/>' },
  ]);
  assert.equal(validateDocumentBuffer(validPptx, 'deck.pptx').valid, true);

  // Plain ZIP renamed to .docx (missing word/document.xml)
  const spoofZip = buildMinimalZip([{ name: 'readme.txt', content: 'not a docx' }]);
  const spoofRes = validateDocumentBuffer(spoofZip, 'fake.docx');
  assert.equal(spoofRes.valid, false);
  if (!spoofRes.valid) {
    assert.equal(spoofRes.code, 'INVALID_SIGNATURE');
  }

  // Zip bomb (compression ratio > 120x)
  const zipBomb = buildMinimalZip([
    { name: '[Content_Types].xml' },
    {
      name: 'word/document.xml',
      declaredCompressedSize: 100,
      declaredUncompressedSize: 50_000_000,
    },
  ]);
  const bombRes = validateDocumentBuffer(zipBomb, 'bomb.docx');
  assert.equal(bombRes.valid, false);
  if (!bombRes.valid) {
    assert.equal(bombRes.code, 'UNSAFE_ARCHIVE');
  }

  // Path traversal inside archive
  const traversalZip = buildMinimalZip([
    { name: '[Content_Types].xml' },
    { name: '../../evil.sh' },
  ]);
  const traversalRes = validateDocumentBuffer(traversalZip, 'evil.docx');
  assert.equal(traversalRes.valid, false);
  if (!traversalRes.valid) {
    assert.equal(traversalRes.code, 'UNSAFE_ARCHIVE');
  }
});

test('formats file sizes cleanly across B, KB, and MB', () => {
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(2048), '2.0 KB');
  assert.equal(formatFileSize(1.5 * 1024 * 1024), '1.50 MB');
});
