import type { DocumentSummary, GroundedAnswer, KeyDataPoint, SummarySection } from './types';

function cleanText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  // Remove non-printable control characters except tab/newline, scrub secret-like tokens & unsafe URL schemes
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\bAIza[0-9A-Za-z_-]{35}\b/g, '[redacted-key]')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----/g, '[redacted-key]')
    .replace(/\b(?:javascript|vbscript|data):/gi, '[blocked-scheme]:')
    .trim()
    .slice(0, maxLength);
}

function cleanStringArray(
  value: unknown,
  maxItems: number,
  maxItemLength: number
): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const cleaned = cleanText(item, maxItemLength);
    if (cleaned && !seen.has(cleaned.toLowerCase())) {
      seen.add(cleaned.toLowerCase());
      out.push(cleaned);
    }
    if (out.length >= maxItems) break;
  }
  return out;
}

function parseSections(value: unknown): SummarySection[] {
  if (!Array.isArray(value)) return [];
  const sections: SummarySection[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const heading = cleanText(rec.heading, 180);
    const summary = cleanText(rec.summary, 1800);
    if (!heading || !summary) continue;
    sections.push({
      heading,
      pageOrSlideRange: cleanText(rec.pageOrSlideRange, 60) || 'Document body',
      summary,
      keyPoints: cleanStringArray(rec.keyPoints, 8, 400),
    });
    if (sections.length >= 20) break;
  }
  return sections;
}

function parseKeyDataPoints(value: unknown): KeyDataPoint[] {
  if (!Array.isArray(value)) return [];
  const points: KeyDataPoint[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const label = cleanText(rec.label, 120);
    const val = cleanText(rec.value, 180);
    if (!label || !val) continue;
    points.push({
      label,
      value: val,
      context: cleanText(rec.context, 300),
      sourceReference: cleanText(rec.sourceReference, 80) || 'Source document',
    });
    if (points.length >= 25) break;
  }
  return points;
}

export type ParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

/**
 * Runtime validation of AI-generated JSON summary output.
 * Never trusts model JSON shape without explicit verification and sanitization.
 */
export function parseAndValidateSummary(rawText: string): ParseResult<DocumentSummary> {
  if (!rawText || typeof rawText !== 'string') {
    return { ok: false, error: 'Model returned an empty response.' };
  }

  // Strip optional markdown code fences if present
  const trimmed = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {
      ok: false,
      error: 'The AI returned a malformed response structure. Please try again.',
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Summary response was not a valid JSON object.' };
  }

  const rec = parsed as Record<string, unknown>;
  const executiveSummary = cleanText(rec.executiveSummary, 3500);
  const keyTakeaways = cleanStringArray(rec.keyTakeaways, 12, 500);

  if (!executiveSummary) {
    return {
      ok: false,
      error: 'The AI response did not include a readable executive summary.',
    };
  }

  const rawCoverage = cleanText(rec.coverageStatus, 30).toLowerCase();
  const coverageStatus: DocumentSummary['coverageStatus'] =
    rawCoverage === 'partial' || rawCoverage === 'visual_assisted'
      ? rawCoverage
      : 'full';

  const summary: DocumentSummary = {
    documentTitle: cleanText(rec.documentTitle, 200) || 'Untitled Document',
    documentType: cleanText(rec.documentType, 80) || 'Document',
    executiveSummary,
    keyTakeaways:
      keyTakeaways.length > 0
        ? keyTakeaways
        : ['Review the executive summary above for the document overview.'],
    sections: parseSections(rec.sections),
    keyDataPoints: parseKeyDataPoints(rec.keyDataPoints),
    conclusions: cleanStringArray(rec.conclusions, 8, 500),
    limitationsAndGaps: cleanStringArray(rec.limitationsAndGaps, 8, 400),
    coverageStatus,
    coverageNote:
      cleanText(rec.coverageNote, 400) ||
      'Summary generated strictly from the uploaded document content.',
    suggestedQuestions: cleanStringArray(rec.suggestedQuestions, 4, 180),
  };

  return { ok: true, data: summary };
}

/**
 * Runtime validation of AI-generated grounded Q&A JSON output.
 */
export function parseAndValidateAnswer(rawText: string): ParseResult<GroundedAnswer> {
  if (!rawText || typeof rawText !== 'string') {
    return { ok: false, error: 'Model returned an empty answer.' };
  }

  const trimmed = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {
      ok: false,
      error: 'The AI returned a malformed answer format. Please ask again.',
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Answer response was not a valid JSON object.' };
  }

  const rec = parsed as Record<string, unknown>;
  const answer = cleanText(rec.answer, 3500);
  if (!answer) {
    return { ok: false, error: 'The AI response did not include an answer.' };
  }

  return {
    ok: true,
    data: {
      answer,
      citations: cleanStringArray(rec.citations, 8, 200),
      notFoundInDocument: Boolean(rec.notFoundInDocument),
      confidenceNote:
        cleanText(rec.confidenceNote, 300) ||
        'Grounded strictly in the uploaded document.',
    },
  };
}
