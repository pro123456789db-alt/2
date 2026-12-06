import {
  EXTENSION_TO_MIME,
  MAX_FILE_SIZE_BYTES,
  MAX_FILE_SIZE_LABEL,
  MAX_FILENAME_LENGTH,
  MAX_PAGE_COUNT,
  OOXML_REQUIRED_ENTRY,
  SUPPORTED_EXTENSIONS,
} from './constants';
import type {
  DocumentInspectionMetadata,
  DocumentValidationResult,
  SupportedExtension,
} from './types';

const ZIP_LOCAL_FILE_HEADER = [0x50, 0x4b, 0x03, 0x04] as const;
const MAX_ZIP_ENTRIES_SCAN = 2000;
const MAX_UNCOMPRESSED_RATIO = 120; // Zip-bomb defense threshold
const MAX_DECLARED_UNCOMPRESSED_BYTES = 150 * 1024 * 1024; // 150 MB

const LATIN1_DECODER = new TextDecoder('latin1');
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: false });

// Reusable byte patterns for zero-allocation scanning across large PDFs
const PATTERN_OBJ = new Uint8Array([0x20, 0x6f, 0x62, 0x6a]); // " obj"
const PATTERN_ENDOBJ = new Uint8Array([0x65, 0x6e, 0x64, 0x6f, 0x62, 0x6a]); // "endobj"
const PATTERN_EOF = new Uint8Array([0x25, 0x25, 0x45, 0x4f, 0x46]); // "%%EOF"
const PATTERN_STARTXREF = new Uint8Array([
  0x73, 0x74, 0x61, 0x72, 0x74, 0x78, 0x72, 0x65, 0x66,
]); // "startxref"
const PATTERN_ENCRYPT = new Uint8Array([
  0x2f, 0x45, 0x6e, 0x63, 0x72, 0x79, 0x70, 0x74,
]); // "/Encrypt"
const PATTERN_FONT = new Uint8Array([0x2f, 0x46, 0x6f, 0x6e, 0x74]); // "/Font"
const PATTERN_TOUNICODE = new Uint8Array([
  0x2f, 0x54, 0x6f, 0x55, 0x6e, 0x69, 0x63, 0x6f, 0x64, 0x65,
]); // "/ToUnicode"
const PATTERN_IMAGE = new Uint8Array([0x2f, 0x49, 0x6d, 0x61, 0x67, 0x65]); // "/Image"
const PATTERN_FLATEDECODE = new Uint8Array([
  0x2f, 0x46, 0x6c, 0x61, 0x74, 0x65, 0x44, 0x65, 0x63, 0x6f, 0x64, 0x65,
]); // "/FlateDecode"
const PATTERN_JAVASCRIPT = new Uint8Array([
  0x2f, 0x4a, 0x61, 0x76, 0x61, 0x53, 0x63, 0x72, 0x69, 0x70, 0x74,
]); // "/JavaScript"
const PATTERN_LAUNCH = new Uint8Array([
  0x2f, 0x4c, 0x61, 0x75, 0x6e, 0x63, 0x68,
]); // "/Launch"
const PATTERN_COUNT = new Uint8Array([0x2f, 0x43, 0x6f, 0x75, 0x6e, 0x74]); // "/Count"
const PATTERN_TYPE_PAGE = new Uint8Array([0x2f, 0x50, 0x61, 0x67, 0x65]); // "/Page"

function matchesAt(bytes: Uint8Array, pos: number, pattern: Uint8Array): boolean {
  const nLen = pattern.length;
  if (pos < 0 || pos + nLen > bytes.length) return false;
  for (let i = 0; i < nLen; i++) {
    if (bytes[pos + i] !== pattern[i]) return false;
  }
  return true;
}

/**
 * Fast native-SIMD-assisted byte sequence search using Uint8Array.prototype.indexOf
 * on the first byte before comparing remaining bytes.
 */
function indexOfPattern(
  haystack: Uint8Array,
  needle: Uint8Array,
  start = 0,
  end = haystack.length
): number {
  const nLen = needle.length;
  if (nLen === 0) return start;
  const maxPos = Math.min(end, haystack.length) - nLen;
  const first = needle[0];
  let pos = haystack.indexOf(first, Math.max(0, start));

  while (pos !== -1 && pos <= maxPos) {
    if (matchesAt(haystack, pos, needle)) return pos;
    pos = haystack.indexOf(first, pos + 1);
  }
  return -1;
}

function isAsciiDigit(b: number): boolean {
  return b >= 0x30 && b <= 0x39;
}

function isWhitespaceByte(b: number): boolean {
  return b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09 || b === 0x0c;
}

function isPdfDelimiter(b: number): boolean {
  return (
    isWhitespaceByte(b) ||
    b === 0x2f || // /
    b === 0x3c || // <
    b === 0x3e || // >
    b === 0x5b || // [
    b === 0x5d || // ]
    b === 0x28 || // (
    b === 0x29 // )
  );
}

/**
 * Single-pass SIMD-accelerated scanner over raw PDF bytes.
 * Jumps directly between '/' (0x2f) name tokens via V8's native memchr indexOf,
 * avoiding both multi-MB string allocations and O(k*n) repeated full-buffer scans.
 */
function scanPdfSignals(bytes: Uint8Array): {
  hasObjects: boolean;
  hasEofMarker: boolean;
  isEncrypted: boolean;
  maxDeclaredPageCount: number | null;
  directPageCount: number;
  hasTextLayer: boolean;
  hasImageXObjects: boolean;
  hasFlateStreams: boolean;
  hasActiveScripts: boolean;
} {
  const len = bytes.length;
  const headEnd = Math.min(len, 65_536);
  const tailStart = Math.max(0, len - 65_536);

  // Check tail first for %%EOF / startxref, falling back to full scan only if absent from tail
  const hasEofMarker =
    indexOfPattern(bytes, PATTERN_EOF, tailStart, len) !== -1 ||
    indexOfPattern(bytes, PATTERN_STARTXREF, tailStart, len) !== -1 ||
    indexOfPattern(bytes, PATTERN_EOF, 0, tailStart) !== -1;

  // Check head first for obj/endobj, falling back only if needed
  const hasObj =
    indexOfPattern(bytes, PATTERN_OBJ, 0, headEnd) !== -1 ||
    indexOfPattern(bytes, PATTERN_OBJ, headEnd, len) !== -1;
  const hasEndObj =
    hasObj &&
    (indexOfPattern(bytes, PATTERN_ENDOBJ, 0, headEnd) !== -1 ||
      indexOfPattern(bytes, PATTERN_ENDOBJ, tailStart, len) !== -1 ||
      indexOfPattern(bytes, PATTERN_ENDOBJ, headEnd, tailStart) !== -1);
  const hasObjects = hasObj && hasEndObj;

  let isEncrypted = false;
  let maxDeclaredPageCount: number | null = null;
  let directPageCount = 0;
  let hasFont = false;
  let hasToUnicode = false;
  let hasImageXObjects = false;
  let hasFlateStreams = false;
  let hasActiveScripts = false;

  // Single SIMD pass jumping strictly on '/' (0x2f) PDF name delimiter bytes
  let pos = bytes.indexOf(0x2f, 0);
  while (pos !== -1 && pos + 1 < len) {
    const nextByte = bytes[pos + 1];

    if (nextByte === 0x45 && !isEncrypted && matchesAt(bytes, pos, PATTERN_ENCRYPT)) {
      let p = pos + PATTERN_ENCRYPT.length;
      while (p < len && isWhitespaceByte(bytes[p])) p++;
      if (
        p < len &&
        (isAsciiDigit(bytes[p]) ||
          (bytes[p] === 0x3c && p + 1 < len && bytes[p + 1] === 0x3c))
      ) {
        isEncrypted = true;
      }
    } else if (nextByte === 0x43 && matchesAt(bytes, pos, PATTERN_COUNT)) {
      let p = pos + PATTERN_COUNT.length;
      if (p < len && isWhitespaceByte(bytes[p])) {
        while (p < len && isWhitespaceByte(bytes[p])) p++;
        let value = 0;
        let digits = 0;
        while (p < len && isAsciiDigit(bytes[p]) && digits < 6) {
          value = value * 10 + (bytes[p] - 0x30);
          digits++;
          p++;
        }
        if (digits > 0 && (p >= len || isPdfDelimiter(bytes[p]))) {
          if (maxDeclaredPageCount === null || value > maxDeclaredPageCount) {
            maxDeclaredPageCount = value;
          }
        }
      }
    } else if (nextByte === 0x50 && matchesAt(bytes, pos, PATTERN_TYPE_PAGE)) {
      const after = pos + PATTERN_TYPE_PAGE.length;
      if (after >= len || isPdfDelimiter(bytes[after])) {
        let back = pos - 1;
        while (back >= 0 && isWhitespaceByte(bytes[back])) back--;
        if (
          back >= 4 &&
          bytes[back - 4] === 0x2f &&
          bytes[back - 3] === 0x54 &&
          bytes[back - 2] === 0x79 &&
          bytes[back - 1] === 0x70 &&
          bytes[back] === 0x65
        ) {
          directPageCount++;
        }
      }
    } else if (nextByte === 0x46) {
      if (!hasFont && matchesAt(bytes, pos, PATTERN_FONT)) {
        hasFont = true;
      } else if (!hasFlateStreams && matchesAt(bytes, pos, PATTERN_FLATEDECODE)) {
        hasFlateStreams = true;
      }
    } else if (nextByte === 0x54 && !hasToUnicode && matchesAt(bytes, pos, PATTERN_TOUNICODE)) {
      hasToUnicode = true;
    } else if (nextByte === 0x49 && !hasImageXObjects && matchesAt(bytes, pos, PATTERN_IMAGE)) {
      hasImageXObjects = true;
    } else if (
      !hasActiveScripts &&
      ((nextByte === 0x4a && matchesAt(bytes, pos, PATTERN_JAVASCRIPT)) ||
        (nextByte === 0x4c && matchesAt(bytes, pos, PATTERN_LAUNCH)))
    ) {
      hasActiveScripts = true;
    }

    pos = bytes.indexOf(0x2f, pos + 1);
  }

  let hasTextOperators = hasFont || hasToUnicode;
  if (!hasTextOperators) {
    const sampleHead = LATIN1_DECODER.decode(
      bytes.subarray(0, Math.min(len, 128 * 1024))
    );
    hasTextOperators = /\bBT\b[\s\S]{0,2000}\b(Tj|TJ)\b/.test(sampleHead);
  }

  return {
    hasObjects,
    hasEofMarker,
    isEncrypted,
    maxDeclaredPageCount,
    directPageCount,
    hasTextLayer: hasTextOperators || (!hasImageXObjects && hasFlateStreams),
    hasImageXObjects,
    hasFlateStreams,
    hasActiveScripts,
  };
}

/**
 * Strips path separators, null bytes, control characters, and traversal sequences
 * so user-supplied filenames are safe for display and export. Never used directly
 * as a filesystem path.
 */
export function sanitizeFilename(rawName: string): string {
  if (typeof rawName !== 'string') {
    return 'document.pdf';
  }
  const normalized = rawName.normalize('NFKC');
  const withoutPaths = normalized.replace(/\\/g, '/').split('/').pop() ?? '';
  const cleaned = withoutPaths
    .replace(/[\u0000-\u001F\u007F<>:"|?*]/g, '')
    .trim()
    .replace(/^\.+/, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return 'document.pdf';
  }

  if (cleaned.length <= MAX_FILENAME_LENGTH) {
    return cleaned;
  }

  const lastDot = cleaned.lastIndexOf('.');
  if (lastDot > 0 && cleaned.length - lastDot <= 10) {
    const ext = cleaned.slice(lastDot);
    const stem = cleaned.slice(0, MAX_FILENAME_LENGTH - ext.length).trim();
    return `${stem}${ext}`;
  }

  return cleaned.slice(0, MAX_FILENAME_LENGTH).trim();
}

export function extractSupportedExtension(
  filename: string
): SupportedExtension | null {
  const lower = filename.toLowerCase().trim();
  for (const ext of SUPPORTED_EXTENSIONS) {
    if (lower.endsWith(ext)) {
      return ext;
    }
  }
  return null;
}

function hasPrefix(bytes: Uint8Array, prefix: readonly number[]): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (bytes[i] !== prefix[i]) return false;
  }
  return true;
}

/**
 * Inspects a PDF binary for header signature, encryption, structural integrity,
 * page count, active script markers, and embedded text-layer presence in O(n)
 * without duplicating multi-MB strings in memory.
 */
function inspectPdfBuffer(
  bytes: Uint8Array,
  sanitizedFilename: string
): DocumentValidationResult {
  const headText = LATIN1_DECODER.decode(
    bytes.subarray(0, Math.min(bytes.length, 1024))
  );
  const trimmedHeadLower = headText.trimStart().toLowerCase();
  if (
    trimmedHeadLower.startsWith('<!doctype') ||
    trimmedHeadLower.startsWith('<html') ||
    trimmedHeadLower.startsWith('<script') ||
    trimmedHeadLower.startsWith('<svg')
  ) {
    return {
      valid: false,
      code: 'INVALID_SIGNATURE',
      message: 'This file contains HTML or script markup instead of a valid PDF.',
      recoveryHint:
        'Select a genuine PDF document (.pdf) exported from a document editor or viewer.',
    };
  }

  const headerMatch = headText.match(/%PDF-(\d+\.\d+)/);
  if (!headerMatch) {
    return {
      valid: false,
      code: 'INVALID_SIGNATURE',
      message: 'File signature does not match a valid PDF document.',
      recoveryHint:
        'Ensure the file is an authentic PDF rather than a renamed image, text, or archive file.',
    };
  }

  const pdfVersion = headerMatch[1];
  const signals = scanPdfSignals(bytes);

  if (!signals.hasEofMarker || !signals.hasObjects) {
    return {
      valid: false,
      code: 'CORRUPTED_PDF',
      message: 'This PDF appears damaged, incomplete, or truncated.',
      recoveryHint:
        'Re-download or re-export the PDF from its original source and try again.',
    };
  }

  if (signals.isEncrypted) {
    return {
      valid: false,
      code: 'ENCRYPTED_PDF',
      message: 'Password-protected or encrypted PDFs cannot be processed.',
      recoveryHint:
        'Remove the password protection or print to an unlocked PDF copy before uploading.',
    };
  }

  let estimatedPageCount: number | null = null;
  if (signals.maxDeclaredPageCount !== null) {
    estimatedPageCount =
      signals.maxDeclaredPageCount > 0
        ? Math.max(signals.maxDeclaredPageCount, signals.directPageCount)
        : signals.directPageCount;
  } else if (signals.directPageCount > 0) {
    estimatedPageCount = signals.directPageCount;
  }

  if (estimatedPageCount === 0) {
    return {
      valid: false,
      code: 'EMPTY_PDF',
      message: 'This PDF contains zero readable pages.',
      recoveryHint:
        'Verify the PDF has at least one page with content before uploading.',
    };
  }

  if (estimatedPageCount !== null && estimatedPageCount > MAX_PAGE_COUNT) {
    return {
      valid: false,
      code: 'TOO_MANY_PAGES',
      message: `This PDF has approximately ${estimatedPageCount} pages, which exceeds the ${MAX_PAGE_COUNT}-page limit.`,
      recoveryHint: `Split the document into sections of ${MAX_PAGE_COUNT} pages or fewer for accurate summarization.`,
    };
  }

  const isLikelyScanned = !signals.hasTextLayer && signals.hasImageXObjects;

  const warnings: string[] = [];
  if (signals.hasActiveScripts) {
    warnings.push(
      'Embedded PDF script or launch actions were detected and ignored safely. Only static document content is analyzed.'
    );
  }
  if (isLikelyScanned) {
    warnings.push(
      'This PDF appears to be scanned or image-based with little embedded text. Visual document reading will be used, and fine print or handwriting may have reduced accuracy.'
    );
  } else if (!signals.hasTextLayer && !signals.hasFlateStreams) {
    warnings.push(
      'No embedded text layer was detected in this PDF. If pages are blank or purely graphical, the summary will note what could not be read.'
    );
  }

  if (estimatedPageCount !== null && estimatedPageCount >= 60) {
    warnings.push(
      `Large document (${estimatedPageCount} pages). Processing may take 20–45 seconds to preserve cross-section accuracy.`
    );
  }

  const metadata: DocumentInspectionMetadata = {
    sanitizedFilename,
    extension: '.pdf',
    mimeType: EXTENSION_TO_MIME['.pdf'],
    sizeBytes: bytes.length,
    pdfVersion,
    estimatedPageCount,
    hasEmbeddedTextLayer: signals.hasTextLayer,
    isLikelyScanned,
    warnings,
  };

  return { valid: true, metadata };
}

/**
 * Inspects OOXML ZIP-based Office documents (.docx, .xlsx, .pptx) for valid ZIP
 * magic bytes, required internal XML structure, and zip-bomb compression ratios.
 */
function inspectOoxmlBuffer(
  bytes: Uint8Array,
  sanitizedFilename: string,
  extension: Exclude<SupportedExtension, '.pdf'>
): DocumentValidationResult {
  if (!hasPrefix(bytes, ZIP_LOCAL_FILE_HEADER)) {
    return {
      valid: false,
      code: 'INVALID_SIGNATURE',
      message: `File signature does not match a valid ${extension.toUpperCase()} document.`,
      recoveryHint: `Ensure this is a modern Office Open XML (${extension}) file, not a legacy binary or renamed file.`,
    };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const requiredEntry = OOXML_REQUIRED_ENTRY[extension];

  // Locate End of Central Directory (EOCD) signature 0x06054b50 from the end of the file
  const maxEocdSearch = Math.min(bytes.length, 65_557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= bytes.length - maxEocdSearch; i--) {
    if (
      i >= 0 &&
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    return {
      valid: false,
      code: 'CORRUPTED_OFFICE_DOCUMENT',
      message: `This ${extension.toUpperCase()} archive is corrupted or incomplete.`,
      recoveryHint:
        'Re-save the document from Word, Excel, or PowerPoint and upload again.',
    };
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (
    totalEntries === 0 ||
    totalEntries > MAX_ZIP_ENTRIES_SCAN ||
    cdOffset + cdSize > bytes.length
  ) {
    return {
      valid: false,
      code: 'UNSAFE_ARCHIVE',
      message: 'This document archive structure exceeds safe processing bounds.',
      recoveryHint: 'Export the document as a standard PDF or re-save a clean copy.',
    };
  }

  let cursor = cdOffset;
  let foundRequiredEntry = false;
  let foundContentTypes = false;
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries && cursor + 46 <= bytes.length; i++) {
    const sig = view.getUint32(cursor, true);
    if (sig !== 0x02014b50) {
      return {
        valid: false,
        code: 'CORRUPTED_OFFICE_DOCUMENT',
        message: `Invalid archive directory structure in ${extension.toUpperCase()} file.`,
        recoveryHint: 'Re-export the file from its source editor and try again.',
      };
    }

    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);

    totalUncompressed += uncompressedSize;
    if (
      totalUncompressed > MAX_DECLARED_UNCOMPRESSED_BYTES ||
      (compressedSize > 0 &&
        uncompressedSize / compressedSize > MAX_UNCOMPRESSED_RATIO)
    ) {
      return {
        valid: false,
        code: 'UNSAFE_ARCHIVE',
        message: 'Document compression ratio exceeds safety limits and was blocked.',
        recoveryHint:
          'Export the document to PDF or remove unusually compressed embedded files.',
      };
    }

    if (cursor + 46 + nameLen > bytes.length) break;
    const entryName = UTF8_DECODER.decode(
      bytes.subarray(cursor + 46, cursor + 46 + nameLen)
    );

    if (entryName.includes('..') || entryName.startsWith('/')) {
      return {
        valid: false,
        code: 'UNSAFE_ARCHIVE',
        message: 'Document archive contains unsafe path entries and was rejected.',
        recoveryHint: 'Re-save a clean copy of the file from a trusted office editor.',
      };
    }

    if (entryName === requiredEntry) foundRequiredEntry = true;
    if (entryName === '[Content_Types].xml') foundContentTypes = true;

    cursor += 46 + nameLen + extraLen + commentLen;
  }

  if (!foundRequiredEntry || !foundContentTypes) {
    return {
      valid: false,
      code: 'INVALID_SIGNATURE',
      message: `This file is a ZIP archive but does not contain valid ${extension.toUpperCase()} document content.`,
      recoveryHint: `Upload an authentic ${extension.toUpperCase()} or PDF document.`,
    };
  }

  const metadata: DocumentInspectionMetadata = {
    sanitizedFilename,
    extension,
    mimeType: EXTENSION_TO_MIME[extension],
    sizeBytes: bytes.length,
    pdfVersion: null,
    estimatedPageCount: null,
    hasEmbeddedTextLayer: true,
    isLikelyScanned: false,
    warnings: [],
  };

  return { valid: true, metadata };
}

/**
 * Validates an uploaded file's filename, extension, size, magic-byte signature,
 * encryption status, and structural safety. Never relies solely on browser MIME types.
 */
export function validateDocumentBuffer(
  bytes: Uint8Array,
  rawFilename: string
): DocumentValidationResult {
  const sanitizedFilename = sanitizeFilename(rawFilename);

  if (!bytes || bytes.length === 0) {
    return {
      valid: false,
      code: 'EMPTY_FILE',
      message: 'The selected file is empty (0 bytes).',
      recoveryHint: 'Choose a non-empty PDF, DOCX, XLSX, or PPTX document.',
    };
  }

  if (bytes.length > MAX_FILE_SIZE_BYTES) {
    return {
      valid: false,
      code: 'FILE_TOO_LARGE',
      message: `File size (${formatFileSize(bytes.length)}) exceeds the ${MAX_FILE_SIZE_LABEL} maximum limit.`,
      recoveryHint: `Compress the file or split it into parts under ${MAX_FILE_SIZE_LABEL} before uploading.`,
    };
  }

  const extension = extractSupportedExtension(sanitizedFilename);
  if (!extension) {
    return {
      valid: false,
      code: 'UNSUPPORTED_EXTENSION',
      message: `Unsupported file type for "${sanitizedFilename}".`,
      recoveryHint:
        'Upload a PDF (.pdf), Word (.docx), Excel (.xlsx), or PowerPoint (.pptx) file.',
    };
  }

  if (extension === '.pdf') {
    return inspectPdfBuffer(bytes, sanitizedFilename);
  }

  return inspectOoxmlBuffer(bytes, sanitizedFilename, extension);
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
