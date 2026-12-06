import type { SupportedExtension, SupportedMimeType, SummaryDepth } from './types';

export const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB strict inline upload limit
export const MAX_FILE_SIZE_LABEL = '15 MB';
export const MAX_PAGE_COUNT = 150;
export const MAX_FILENAME_LENGTH = 160;
export const MAX_FOCUS_NOTE_LENGTH = 240;
export const MAX_QUESTION_LENGTH = 400;

export const API_TIMEOUT_MS = 60_000;
export const MAX_TRANSIENT_RETRIES = 2;

export const RATE_LIMIT_WINDOW_MS = 60_000;
export const RATE_LIMIT_MAX_REQUESTS = 12;
export const RATE_LIMIT_MAX_TRACKED_KEYS = 2_000;

export const GEMINI_SUMMARY_MODEL = 'gemini-4-hydrogen';

export const SUPPORTED_EXTENSIONS: readonly SupportedExtension[] = [
  '.pdf',
  '.docx',
  '.xlsx',
  '.pptx',
] as const;

export const EXTENSION_TO_MIME: Record<SupportedExtension, SupportedMimeType> = {
  '.pdf': 'application/pdf',
  '.docx':
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx':
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx':
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export const OOXML_REQUIRED_ENTRY: Record<
  Exclude<SupportedExtension, '.pdf'>,
  string
> = {
  '.docx': 'word/document.xml',
  '.xlsx': 'xl/workbook.xml',
  '.pptx': 'ppt/presentation.xml',
};

export const FILE_INPUT_ACCEPT = [
  '.pdf',
  '.docx',
  '.xlsx',
  '.pptx',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
].join(',');

export const SUMMARY_DEPTH_OPTIONS: readonly {
  id: SummaryDepth;
  label: string;
  description: string;
}[] = [
  {
    id: 'brief',
    label: 'Brief',
    description: 'Core thesis and 3–5 critical points for rapid scanning.',
  },
  {
    id: 'standard',
    label: 'Standard',
    description: 'Balanced executive summary, section highlights, and key figures.',
  },
  {
    id: 'detailed',
    label: 'Detailed',
    description: 'Comprehensive section-by-section synthesis with citations and caveats.',
  },
] as const;
