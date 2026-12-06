'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  RotateCcw,
} from 'lucide-react';
import {
  buildSafeExportFilename,
  downloadTextFile,
  formatSummaryAsMarkdown,
} from '@/lib/export-utils';
import { formatFileSize } from '@/lib/document-validator';
import type {
  DocumentInspectionMetadata,
  DocumentSummary,
  QAExchange,
  SummaryDepth,
} from '@/lib/types';
import { DocumentQA } from './DocumentQA';

type ResultTabId = 'overview' | 'sections' | 'data' | 'qa';

interface SummaryViewerProps {
  file: File;
  summary: DocumentSummary;
  metadata: DocumentInspectionMetadata;
  depth: SummaryDepth;
  processingMs: number;
  cached?: boolean;
  exchanges: QAExchange[];
  onNewExchange: (exchange: QAExchange) => void;
  onReset: () => void;
}

const TABS: readonly { id: ResultTabId; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'sections', label: 'Sections' },
  { id: 'data', label: 'Data & Figures' },
  { id: 'qa', label: 'Ask Document' },
] as const;

export function SummaryViewer({
  file,
  summary,
  metadata,
  depth,
  processingMs,
  cached,
  exchanges,
  onNewExchange,
  onReset,
}: SummaryViewerProps) {
  const [activeTab, setActiveTab] = useState<ResultTabId>('overview');
  const [copied, setCopied] = useState(false);
  const [copyStatusText, setCopyStatusText] = useState('');
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Move focus cleanly to the summary title when a new summary renders
  useEffect(() => {
    headingRef.current?.focus();
  }, [summary.documentTitle, processingMs]);

  function handleTabKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | null = null;
    if (e.key === 'ArrowRight') nextIndex = (index + 1) % TABS.length;
    else if (e.key === 'ArrowLeft')
      nextIndex = (index - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = TABS.length - 1;

    if (nextIndex !== null) {
      e.preventDefault();
      setActiveTab(TABS[nextIndex].id);
      tabRefs.current[nextIndex]?.focus();
    }
  }

  async function handleCopy() {
    const markdown = formatSummaryAsMarkdown(summary, metadata, depth);
    try {
      await navigator.clipboard.writeText(markdown);
      setCopied(true);
      setCopyStatusText('Summary copied to clipboard.');
      setTimeout(() => {
        setCopied(false);
        setCopyStatusText('');
      }, 2500);
    } catch {
      setCopyStatusText('Clipboard access unavailable. Use Export Markdown instead.');
    }
  }

  function handleExport(ext: 'md' | 'txt') {
    const content = formatSummaryAsMarkdown(summary, metadata, depth);
    const filename = buildSafeExportFilename(metadata.sanitizedFilename, ext);
    downloadTextFile(
      content,
      filename,
      ext === 'md' ? 'text/markdown' : 'text/plain'
    );
  }

  const coverageLabel =
    summary.coverageStatus === 'full'
      ? 'Full document read'
      : summary.coverageStatus === 'visual_assisted'
        ? 'Visual-assisted read'
        : 'Partial document read';

  return (
    <article
      aria-labelledby="summary-result-heading"
      className="flex flex-col divide-y divide-slate-200"
    >
      {/* Header & Actions */}
      <div className="space-y-4 p-6 sm:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1.5 min-w-0">
            <p className="text-xs font-medium text-slate-600">
              <span>{summary.documentType}</span>
              <span aria-hidden="true"> · </span>
              <span className="capitalize">{depth} summary</span>
              <span aria-hidden="true"> · </span>
              <span>{coverageLabel}</span>
            </p>
            <h2
              ref={headingRef}
              tabIndex={-1}
              id="summary-result-heading"
              className="font-display text-2xl font-bold tracking-tight text-slate-950 focus:outline-none break-words"
            >
              {summary.documentTitle}
            </h2>
            <p className="font-mono text-xs text-slate-600 tabular-nums">
              {metadata.sanitizedFilename} · {formatFileSize(metadata.sizeBytes)}
              {metadata.estimatedPageCount
                ? ` · ${metadata.estimatedPageCount} ${
                    metadata.estimatedPageCount === 1 ? 'page' : 'pages'
                  }`
                : ''}
              {' · '}
              {cached
                ? 'Loaded from session memory'
                : `${(processingMs / 1000).toFixed(1)}s`}
            </p>
          </div>
        </div>

        {/* Single-line Action Toolbar */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap cursor-pointer"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
            )}
            <span>{copied ? 'Copied' : 'Copy Summary'}</span>
          </button>

          <button
            type="button"
            onClick={() => handleExport('md')}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
            <span>Export .md</span>
          </button>

          <button
            type="button"
            onClick={() => handleExport('txt')}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
            <span>Export .txt</span>
          </button>

          <button
            type="button"
            onClick={onReset}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap cursor-pointer sm:ml-auto"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset Workspace</span>
          </button>
        </div>

        <div aria-live="polite" className="sr-only">
          {copyStatusText}
        </div>

        {/* Honest Coverage / Partial Processing Disclosure */}
        {summary.coverageStatus !== 'full' && (
          <div
            role="note"
            className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs leading-relaxed text-amber-950"
          >
            <AlertTriangle
              className="mt-0.5 h-4 w-4 text-amber-700 shrink-0"
              aria-hidden="true"
            />
            <div>
              <span className="font-semibold">Coverage notice: </span>
              <span>{summary.coverageNote}</span>
            </div>
          </div>
        )}
      </div>

      {/* Accessible WAI-ARIA Tablist */}
      <div className="px-6 pt-3 sm:px-8">
        <div
          role="tablist"
          aria-label="Summary views"
          className="flex gap-1 overflow-x-auto"
        >
          {TABS.map((tab, idx) => {
            const isSelected = activeTab === tab.id;
            const countSuffix =
              tab.id === 'sections' && summary.sections.length > 0
                ? ` (${summary.sections.length})`
                : tab.id === 'data' && summary.keyDataPoints.length > 0
                  ? ` (${summary.keyDataPoints.length})`
                  : tab.id === 'qa' && exchanges.length > 0
                    ? ` (${exchanges.length})`
                    : '';

            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                type="button"
                role="tab"
                id={`tab-${tab.id}`}
                aria-selected={isSelected}
                aria-controls={`panel-${tab.id}`}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={`min-h-[42px] border-b-2 px-3.5 py-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isSelected
                    ? 'border-blue-700 text-blue-800'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
                {countSuffix && (
                  <span className="font-mono text-xs tabular-nums">
                    {countSuffix}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Tab Panel */}
      <div className="p-6 sm:p-8">
        {activeTab === 'overview' && (
          <div
            role="tabpanel"
            id="panel-overview"
            aria-labelledby="tab-overview"
            className="space-y-8"
          >
            <section aria-labelledby="exec-summary-heading" className="space-y-2.5">
              <h3
                id="exec-summary-heading"
                className="font-display text-base font-semibold text-slate-900"
              >
                Executive Summary
              </h3>
              <p className="text-[15px] leading-relaxed text-slate-800 whitespace-pre-line">
                {summary.executiveSummary}
              </p>
            </section>

            <section
              aria-labelledby="key-takeaways-heading"
              className="space-y-3 border-t border-slate-100 pt-6"
            >
              <h3
                id="key-takeaways-heading"
                className="font-display text-base font-semibold text-slate-900"
              >
                Key Takeaways
              </h3>
              <ul className="space-y-2.5 text-sm leading-relaxed text-slate-800 list-disc pl-5 marker:text-blue-700">
                {summary.keyTakeaways.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
            </section>

            {summary.conclusions.length > 0 && (
              <section
                aria-labelledby="conclusions-heading"
                className="space-y-3 border-t border-slate-100 pt-6"
              >
                <h3
                  id="conclusions-heading"
                  className="font-display text-base font-semibold text-slate-900"
                >
                  Conclusions &amp; Recommendations
                </h3>
                <ul className="space-y-2 text-sm leading-relaxed text-slate-800 list-disc pl-5 marker:text-slate-600">
                  {summary.conclusions.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </section>
            )}

            <section
              aria-labelledby="limitations-heading"
              className="space-y-2.5 border-t border-slate-100 pt-6"
            >
              <h3
                id="limitations-heading"
                className="font-display text-sm font-semibold text-slate-900"
              >
                Grounding &amp; Limitations
              </h3>
              <p className="text-xs leading-relaxed text-slate-600">
                {summary.coverageNote}
              </p>
              {summary.limitationsAndGaps.length > 0 && (
                <ul className="space-y-1.5 text-xs leading-relaxed text-slate-700 list-disc pl-5 marker:text-amber-700">
                  {summary.limitationsAndGaps.map((gap) => (
                    <li key={gap}>{gap}</li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

        {activeTab === 'sections' && (
          <div
            role="tabpanel"
            id="panel-sections"
            aria-labelledby="tab-sections"
            className="space-y-6"
          >
            {summary.sections.length === 0 ? (
              <p className="text-sm text-slate-600">
                This short document did not contain distinct subsections. Review the Overview tab for the complete summary.
              </p>
            ) : (
              <ol className="divide-y divide-slate-200">
                {summary.sections.map((section, idx) => (
                  <li
                    key={`${section.heading}-${idx}`}
                    className="space-y-3 py-5 first:pt-0 last:pb-0"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="font-display text-base font-semibold text-slate-900">
                        {String(idx + 1).padStart(2, '0')}. {section.heading}
                      </h3>
                      <span className="font-mono text-xs text-slate-600 tabular-nums">
                        {section.pageOrSlideRange}
                      </span>
                    </div>
                    <p className="text-sm leading-relaxed text-slate-800">
                      {section.summary}
                    </p>
                    {section.keyPoints.length > 0 && (
                      <ul className="space-y-1.5 text-sm text-slate-700 list-disc pl-5 marker:text-slate-600">
                        {section.keyPoints.map((kp) => (
                          <li key={kp}>{kp}</li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}

        {activeTab === 'data' && (
          <div
            role="tabpanel"
            id="panel-data"
            aria-labelledby="tab-data"
            className="space-y-4"
          >
            {summary.keyDataPoints.length === 0 ? (
              <p className="text-sm text-slate-600">
                No explicit numerical metrics, dates, or tabular data points were identified in this document.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <th scope="col" className="py-2.5 pr-4">
                        Metric / Item
                      </th>
                      <th scope="col" className="py-2.5 pr-4">
                        Value
                      </th>
                      <th scope="col" className="py-2.5 pr-4">
                        Context
                      </th>
                      <th scope="col" className="py-2.5 text-right">
                        Source
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {summary.keyDataPoints.map((dp, idx) => (
                      <tr
                        key={`${dp.label}-${idx}`}
                        className="hover:bg-slate-50/80"
                      >
                        <td className="py-3 pr-4 font-medium text-slate-900">
                          {dp.label}
                        </td>
                        <td className="py-3 pr-4 font-mono text-xs font-semibold text-blue-800 tabular-nums whitespace-nowrap">
                          {dp.value}
                        </td>
                        <td className="py-3 pr-4 text-slate-700">
                          {dp.context}
                        </td>
                        <td className="py-3 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          {dp.sourceReference}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {activeTab === 'qa' && (
          <div
            role="tabpanel"
            id="panel-qa"
            aria-labelledby="tab-qa"
          >
            <DocumentQA
              file={file}
              suggestedQuestions={summary.suggestedQuestions}
              exchanges={exchanges}
              onNewExchange={onNewExchange}
            />
          </div>
        )}
      </div>
    </article>
  );
}
