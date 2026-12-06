export type SupportedExtension = '.pdf' | '.docx' | '.xlsx' | '.pptx';

export type SupportedMimeType =
  | 'application/pdf'
  | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  | 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  | 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

export type SummaryDepth = 'brief' | 'standard' | 'detailed';

export type ValidationErrorCode =
  | 'EMPTY_FILE'
  | 'FILE_TOO_LARGE'
  | 'UNSUPPORTED_EXTENSION'
  | 'INVALID_SIGNATURE'
  | 'CORRUPTED_PDF'
  | 'ENCRYPTED_PDF'
  | 'EMPTY_PDF'
  | 'TOO_MANY_PAGES'
  | 'CORRUPTED_OFFICE_DOCUMENT'
  | 'INVALID_FILENAME'
  | 'UNSAFE_ARCHIVE';

export interface DocumentInspectionMetadata {
  sanitizedFilename: string;
  extension: SupportedExtension;
  mimeType: SupportedMimeType;
  sizeBytes: number;
  pdfVersion: string | null;
  estimatedPageCount: number | null;
  hasEmbeddedTextLayer: boolean | null;
  isLikelyScanned: boolean;
  warnings: string[];
}

export type DocumentValidationResult =
  | {
      valid: true;
      metadata: DocumentInspectionMetadata;
    }
  | {
      valid: false;
      code: ValidationErrorCode;
      message: string;
      recoveryHint: string;
    };

export interface SummarySection {
  heading: string;
  pageOrSlideRange: string;
  summary: string;
  keyPoints: string[];
}

export interface KeyDataPoint {
  label: string;
  value: string;
  context: string;
  sourceReference: string;
}

export interface DocumentSummary {
  documentTitle: string;
  documentType: string;
  executiveSummary: string;
  keyTakeaways: string[];
  sections: SummarySection[];
  keyDataPoints: KeyDataPoint[];
  conclusions: string[];
  limitationsAndGaps: string[];
  coverageStatus: 'full' | 'partial' | 'visual_assisted';
  coverageNote: string;
  suggestedQuestions: string[];
}

export interface SummarizeSuccessResponse {
  ok: true;
  summary: DocumentSummary;
  metadata: DocumentInspectionMetadata;
  processingMs: number;
  depth: SummaryDepth;
  model: string;
  cached?: boolean;
}

export interface ApiErrorResponse {
  ok: false;
  code: string;
  error: string;
  recoveryHint?: string;
  retryable?: boolean;
}

export type SummarizeApiResponse = SummarizeSuccessResponse | ApiErrorResponse;

export interface GroundedAnswer {
  answer: string;
  citations: string[];
  notFoundInDocument: boolean;
  confidenceNote: string;
}

export interface AskSuccessResponse {
  ok: true;
  result: GroundedAnswer;
  processingMs: number;
}

export type AskApiResponse = AskSuccessResponse | ApiErrorResponse;

export interface QAExchange {
  id: string;
  question: string;
  result: GroundedAnswer;
  processingMs: number;
  timestamp: string;
}
