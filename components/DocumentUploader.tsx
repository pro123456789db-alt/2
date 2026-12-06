'use client';

import { memo, useState, type DragEvent, type RefObject } from 'react';
import {
  AlertTriangle,
  FileText,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  FILE_INPUT_ACCEPT,
  MAX_FILE_SIZE_LABEL,
  MAX_FOCUS_NOTE_LENGTH,
  MAX_PAGE_COUNT,
  SUMMARY_DEPTH_OPTIONS,
} from '@/lib/constants';
import { formatFileSize } from '@/lib/document-validator';
import {
  createSampleFile,
  SAMPLE_DOCUMENTS,
  type SampleDocumentDefinition,
} from '@/lib/sample-pdfs';
import type { DocumentInspectionMetadata, SummaryDepth } from '@/lib/types';

interface DocumentUploaderProps {
  fileInputRef: RefObject<HTMLInputElement | null>;
  stagedFile: File | null;
  metadata: DocumentInspectionMetadata | null;
  depth: SummaryDepth;
  focusNote: string;
  isProcessing: boolean;
  onFileSelected: (file: File) => void;
  onDepthChange: (depth: SummaryDepth) => void;
  onFocusNoteChange: (value: string) => void;
  onSummarize: () => void;
  onClearFile: () => void;
}

export const DocumentUploader = memo(function DocumentUploader({
  fileInputRef,
  stagedFile,
  metadata,
  depth,
  focusNote,
  isProcessing,
  onFileSelected,
  onDepthChange,
  onFocusNoteChange,
  onSummarize,
  onClearFile,
}: DocumentUploaderProps) {
  const [isDragging, setIsDragging] = useState(false);

  function handleInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) {
      onFileSelected(file);
    }
    // Reset input value so re-selecting the same file triggers onChange
    e.target.value = '';
  }

  function handleDragOver(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    if (!isProcessing) setIsDragging(true);
  }

  function handleDragLeave(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    if (isProcessing) return;
    const droppedFile = e.dataTransfer.files?.[0];
    if (droppedFile) {
      onFileSelected(droppedFile);
    }
  }

  function handleSampleClick(sample: SampleDocumentDefinition) {
    if (isProcessing) return;
    const file = createSampleFile(sample);
    onFileSelected(file);
  }

  return (
    <section
      aria-labelledby="upload-panel-heading"
      className="flex h-full flex-col gap-5 rounded-xl border border-slate-200 bg-white p-5 sm:p-6"
    >
      <div className="space-y-1">
        <h2
          id="upload-panel-heading"
          className="font-display text-lg font-semibold text-slate-900"
        >
          1. Select document
        </h2>
        <p id="upload-constraints" className="text-xs sm:text-sm text-slate-600">
          PDF, DOCX, XLSX, or PPTX · Up to {MAX_FILE_SIZE_LABEL} · Max {MAX_PAGE_COUNT} PDF pages
        </p>
      </div>

      {/* File input & progressive drag-and-drop region */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`rounded-lg border border-dashed p-4 transition-colors ${
          isDragging
            ? 'border-blue-600 bg-blue-50/70'
            : 'border-slate-300 bg-slate-50/70'
        }`}
      >
        <div className="flex flex-col items-start gap-3">
          <div className="flex items-center gap-3">
            <div
              aria-hidden="true"
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-blue-700 shrink-0"
            >
              <Upload className="h-5 w-5" />
            </div>
            <div className="space-y-0.5">
              <p className="text-sm font-medium text-slate-900">
                Drop a file here or browse from your device
              </p>
              <p className="text-xs text-slate-600">
                Validated locally and on the server before analysis.
              </p>
            </div>
          </div>

          <div className="relative">
            <input
              ref={fileInputRef}
              id="document-file-input"
              type="file"
              accept={FILE_INPUT_ACCEPT}
              onChange={handleInputChange}
              disabled={isProcessing}
              aria-describedby="upload-constraints"
              className="peer sr-only"
            />
            <label
              htmlFor="document-file-input"
              className={`inline-flex min-h-[42px] items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-100 peer-focus-visible:ring-2 peer-focus-visible:ring-blue-700 peer-focus-visible:ring-offset-2 whitespace-nowrap cursor-pointer ${
                isProcessing ? 'pointer-events-none opacity-50' : ''
              }`}
            >
              Choose PDF or Office File
            </label>
          </div>
        </div>
      </div>

      {/* Staged document details */}
      {stagedFile && metadata && (
        <div className="space-y-3 border-t border-slate-200 pt-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <FileText
                className="mt-0.5 h-5 w-5 text-blue-700 shrink-0"
                aria-hidden="true"
              />
              <div className="min-w-0 space-y-1">
                <p className="truncate text-sm font-semibold text-slate-900" title={metadata.sanitizedFilename}>
                  {metadata.sanitizedFilename}
                </p>
                <p className="text-xs text-slate-600 font-mono tabular-nums">
                  {metadata.extension.replace('.', '').toUpperCase()}
                  {metadata.pdfVersion ? ` ${metadata.pdfVersion}` : ''}
                  {' · '}
                  {formatFileSize(metadata.sizeBytes)}
                  {metadata.estimatedPageCount
                    ? ` · ${metadata.estimatedPageCount} ${
                        metadata.estimatedPageCount === 1 ? 'page' : 'pages'
                      }`
                    : ''}
                  {metadata.hasEmbeddedTextLayer === true
                    ? ' · Text layer verified'
                    : metadata.isLikelyScanned
                      ? ' · Scanned / visual read'
                      : ''}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClearFile}
              disabled={isProcessing}
              aria-label={`Remove ${metadata.sanitizedFilename}`}
              className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:opacity-40 cursor-pointer shrink-0"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {metadata.warnings.length > 0 && (
            <div
              role="note"
              className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-950"
            >
              <AlertTriangle
                className="mt-0.5 h-4 w-4 text-amber-700 shrink-0"
                aria-hidden="true"
              />
              <div className="space-y-1">
                {metadata.warnings.map((warning) => (
                  <p key={warning}>{warning}</p>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Summary Depth Fieldset (wrapped so border sits cleanly above legend) */}
      <div className="border-t border-slate-200 pt-4">
        <fieldset
          disabled={isProcessing}
          aria-describedby="depth-description"
          className="space-y-2.5"
        >
          <legend className="font-display text-sm font-semibold text-slate-900">
            2. Summary depth
          </legend>
          <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-slate-100 p-1">
            {SUMMARY_DEPTH_OPTIONS.map((option) => {
              const active = depth === option.id;
              return (
                <label
                  key={option.id}
                  className={`flex min-h-[40px] cursor-pointer items-center justify-center rounded-md px-3 py-2 text-sm font-medium transition-colors focus-within:ring-2 focus-within:ring-blue-700 focus-within:ring-offset-1 whitespace-nowrap ${
                    active
                      ? 'bg-white text-slate-950 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <input
                    type="radio"
                    name="summary-depth"
                    value={option.id}
                    checked={active}
                    onChange={() => onDepthChange(option.id)}
                    className="sr-only"
                  />
                  <span>{option.label}</span>
                </label>
              );
            })}
          </div>
          <p id="depth-description" className="text-xs text-slate-600">
            {SUMMARY_DEPTH_OPTIONS.find((o) => o.id === depth)?.description}
          </p>
        </fieldset>
      </div>

      {/* Optional Focus Note */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="focus-note-input"
            className="text-sm font-medium text-slate-800"
          >
            Focus area <span className="font-normal text-slate-600">(optional)</span>
          </label>
          <span className="font-mono text-xs text-slate-600 tabular-nums">
            {focusNote.length}/{MAX_FOCUS_NOTE_LENGTH}
          </span>
        </div>
        <input
          id="focus-note-input"
          type="text"
          value={focusNote}
          maxLength={MAX_FOCUS_NOTE_LENGTH}
          disabled={isProcessing}
          onChange={(e) => onFocusNoteChange(e.target.value)}
          placeholder="e.g., Methodology, budget constraints, or timeline risks"
          className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-500 focus:border-blue-700 disabled:bg-slate-50"
        />
      </div>

      {/* Primary CTA */}
      <div className="flex flex-col gap-1.5">
        <button
          type="button"
          onClick={onSummarize}
          disabled={!stagedFile || !metadata || isProcessing}
          aria-describedby={!stagedFile ? 'summarize-disabled-hint' : undefined}
          className="inline-flex min-h-[46px] w-full items-center justify-center rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600 whitespace-nowrap cursor-pointer"
        >
          {isProcessing ? 'Summarizing Document…' : 'Summarize Document'}
        </button>
        {!stagedFile && (
          <p id="summarize-disabled-hint" className="text-xs text-slate-600">
            Select a valid document or load a sample PDF below to enable summarization.
          </p>
        )}
      </div>

      {/* Built-in real sample PDFs */}
      <div className="space-y-2 border-t border-slate-200 pt-4">
        <p className="text-xs font-semibold text-slate-700">
          Or try a sample PDF
        </p>
        <div className="flex flex-col gap-1.5">
          {SAMPLE_DOCUMENTS.map((sample) => (
            <button
              key={sample.id}
              type="button"
              disabled={isProcessing}
              onClick={() => handleSampleClick(sample)}
              className="flex min-h-[40px] w-full flex-col items-start rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/40 disabled:opacity-50 cursor-pointer"
            >
              <span className="text-xs font-semibold text-slate-900">
                {sample.label}
              </span>
              <span className="text-xs text-slate-600">{sample.description}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
});
