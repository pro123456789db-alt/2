import { formatFileSize } from './document-validator';
import type { DocumentInspectionMetadata, DocumentSummary, SummaryDepth } from './types';

function escapeMarkdownHtml(text: string): string {
  return text.replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function formatSummaryAsMarkdown(
  summary: DocumentSummary,
  metadata: DocumentInspectionMetadata,
  depth: SummaryDepth
): string {
  const esc = (s: string) => escapeMarkdownHtml(s);
  const lines: string[] = [
    `# ${esc(summary.documentTitle)}`,
    '',
    `- **Source file:** ${esc(metadata.sanitizedFilename)} (${formatFileSize(metadata.sizeBytes)})`,
    `- **Document type:** ${esc(summary.documentType)}`,
    `- **Summary depth:** ${depth}`,
    `- **Coverage:** ${summary.coverageStatus} — ${esc(summary.coverageNote)}`,
    '',
    '## Executive Summary',
    '',
    esc(summary.executiveSummary),
    '',
    '## Key Takeaways',
    '',
    ...summary.keyTakeaways.map((item) => `- ${esc(item)}`),
  ];

  if (summary.sections.length > 0) {
    lines.push('', '## Section Breakdown', '');
    for (const sec of summary.sections) {
      lines.push(
        `### ${esc(sec.heading)} (${esc(sec.pageOrSlideRange)})`,
        '',
        esc(sec.summary),
        ''
      );
      for (const point of sec.keyPoints) {
        lines.push(`- ${esc(point)}`);
      }
      lines.push('');
    }
  }

  if (summary.keyDataPoints.length > 0) {
    lines.push('## Key Data, Metrics & Dates', '');
    lines.push('| Item | Value | Context | Reference |');
    lines.push('| --- | --- | --- | --- |');
    for (const dp of summary.keyDataPoints) {
      const escCell = (s: string) =>
        esc(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
      lines.push(
        `| ${escCell(dp.label)} | ${escCell(dp.value)} | ${escCell(dp.context)} | ${escCell(dp.sourceReference)} |`
      );
    }
    lines.push('');
  }

  if (summary.conclusions.length > 0) {
    lines.push('## Conclusions & Next Steps', '');
    lines.push(...summary.conclusions.map((c) => `- ${esc(c)}`), '');
  }

  if (summary.limitationsAndGaps.length > 0) {
    lines.push('## Limitations & Unverified Gaps', '');
    lines.push(...summary.limitationsAndGaps.map((l) => `- ${esc(l)}`), '');
  }

  return lines.join('\n').trim() + '\n';
}

export function buildSafeExportFilename(
  originalFilename: string,
  ext: 'md' | 'txt'
): string {
  const stem = originalFilename
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return `${stem || 'document'}_summary.${ext}`;
}

/**
 * Triggers a clean browser download and revokes the temporary Object URL
 * immediately afterward to prevent memory leaks.
 */
export function downloadTextFile(
  content: string,
  filename: string,
  mimeType: string
): void {
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 100);
}
