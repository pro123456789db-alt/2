'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { AlertCircle, BookOpen, CheckCircle2, FileSearch, ShieldCheck } from 'lucide-react';
import { computeContentHash, SessionSummaryCache } from '@/lib/client-cache';
import { validateDocumentBuffer } from '@/lib/document-validator';
import type {
  DocumentInspectionMetadata,
  QAExchange,
  SummarizeApiResponse,
  SummarizeSuccessResponse,
  SummaryDepth,
} from '@/lib/types';
import { DocumentUploader } from './DocumentUploader';
import { Header } from './Header';
import { ProcessingStatus } from './ProcessingStatus';
import { TransparencySection } from './TransparencySection';

const SummaryViewer = dynamic(
  () => import('./SummaryViewer').then((mod) => mod.SummaryViewer),
  {
    loading: () => (
      <div
        role="status"
        aria-live="polite"
        className="p-6 sm:p-8 text-sm text-slate-600"
      >
        Loading summary view…
      </div>
    ),
  }
);

type WorkspaceStatus = 'idle' | 'staged' | 'processing' | 'completed' | 'error';

interface ErrorState {
  title: string;
  message: string;
  recoveryHint?: string;
  retryable: boolean;
}

export function SummarizerWorkspace() {
  const [status, setStatus] = useState<WorkspaceStatus>('idle');
  const [stagedFile, setStagedFile] = useState<File | null>(null);
  const [contentHash, setContentHash] = useState<string>('');
  const [metadata, setMetadata] = useState<DocumentInspectionMetadata | null>(null);
  const [depth, setDepth] = useState<SummaryDepth>('standard');
  const [focusNote, setFocusNote] = useState('');
  const [stageMessage, setStageMessage] = useState('');
  const [progressPercent, setProgressPercent] = useState(0);
  const [result, setResult] = useState<SummarizeSuccessResponse | null>(null);
  const [errorState, setErrorState] = useState<ErrorState | null>(null);
  const [exchanges, setExchanges] = useState<QAExchange[]>([]);
  const [statusAnnouncement, setStatusAnnouncement] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const errorBannerRef = useRef<HTMLDivElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const stageTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const sessionCacheRef = useRef<SessionSummaryCache>(new SessionSummaryCache());

  const clearTimers = useCallback(() => {
    for (const t of stageTimersRef.current) {
      clearTimeout(t);
    }
    stageTimersRef.current = [];
  }, []);

  // Release in-flight requests and timers on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      clearTimers();
    };
  }, [clearTimers]);

  const handleFileSelected = useCallback(
    async (file: File) => {
      abortControllerRef.current?.abort();
      clearTimers();

      setErrorState(null);
      setResult(null);
      setExchanges([]);

      try {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        const validation = validateDocumentBuffer(bytes, file.name);

        if (!validation.valid) {
          setStagedFile(null);
          setMetadata(null);
          setContentHash('');
          setStatus('error');
          setErrorState({
            title: 'Document validation failed',
            message: validation.message,
            recoveryHint: validation.recoveryHint,
            retryable: false,
          });
          setStatusAnnouncement(`Validation error: ${validation.message}`);
          requestAnimationFrame(() => errorBannerRef.current?.focus());
          return;
        }

        const hash = await computeContentHash(bytes);
        setStagedFile(file);
        setMetadata(validation.metadata);
        setContentHash(hash);
        setStatus('staged');
        setStatusAnnouncement(
          `${validation.metadata.sanitizedFilename} validated and ready to summarize.`
        );
      } catch {
        setStagedFile(null);
        setMetadata(null);
        setContentHash('');
        setStatus('error');
        setErrorState({
          title: 'Could not read selected file',
          message: 'Your browser could not read the file bytes.',
          recoveryHint: 'Verify the file is still on disk and try selecting it again.',
          retryable: false,
        });
        requestAnimationFrame(() => errorBannerRef.current?.focus());
      }
    },
    [clearTimers]
  );

  const handleSummarize = useCallback(async () => {
    if (!stagedFile || !metadata || status === 'processing') return;

    const cacheKey = SessionSummaryCache.buildKey(contentHash, depth, focusNote);
    const cachedResult = sessionCacheRef.current.get(cacheKey);
    if (cachedResult) {
      setErrorState(null);
      setResult({ ...cachedResult, cached: true });
      setStatus('completed');
      setStatusAnnouncement('Summary loaded from current session memory.');
      return;
    }

    abortControllerRef.current?.abort();
    clearTimers();

    const controller = new AbortController();
    abortControllerRef.current = controller;

    setErrorState(null);
    setStatus('processing');
    setProgressPercent(15);
    setStageMessage('Uploading document and running server-side binary checks…');
    setStatusAnnouncement('Started summarizing document.');

    stageTimersRef.current.push(
      setTimeout(() => {
        setProgressPercent(42);
        setStageMessage('Extracting structure, key points, and exact figures…');
      }, 1200),
      setTimeout(() => {
        setProgressPercent(74);
        setStageMessage('Synthesizing grounded summary and checking citations…');
      }, 4000),
      setTimeout(() => {
        setProgressPercent(90);
        setStageMessage('Validating output structure before display…');
      }, 9000)
    );

    try {
      const formData = new FormData();
      formData.append('file', stagedFile);
      formData.append('depth', depth);
      if (focusNote.trim()) {
        formData.append('focusNote', focusNote.trim());
      }

      const response = await fetch('/api/summarize', {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      });

      const payload = (await response.json()) as SummarizeApiResponse;
      clearTimers();

      if (!response.ok || !payload.ok) {
        const errBody = !payload.ok
          ? payload
          : {
              error: 'Document summarization failed unexpectedly.',
              recoveryHint: 'Try again or choose another file.',
              retryable: true,
            };
        setStatus('error');
        setErrorState({
          title: 'Summarization could not complete',
          message: errBody.error,
          recoveryHint: errBody.recoveryHint,
          retryable: Boolean(errBody.retryable),
        });
        setStatusAnnouncement(`Error: ${errBody.error}`);
        requestAnimationFrame(() => errorBannerRef.current?.focus());
        return;
      }

      sessionCacheRef.current.set(cacheKey, payload);
      setProgressPercent(100);
      setResult(payload);
      setStatus('completed');
      setStatusAnnouncement(
        `Summary ready for ${payload.summary.documentTitle}.`
      );
    } catch (err) {
      clearTimers();
      if (err instanceof Error && err.name === 'AbortError') {
        setStatus(stagedFile ? 'staged' : 'idle');
        setStageMessage('');
        setProgressPercent(0);
        setStatusAnnouncement('Document processing cancelled.');
        return;
      }

      setStatus('error');
      setErrorState({
        title: 'Network connection interrupted',
        message: 'Unable to reach the summarization service.',
        recoveryHint: 'Check your connection and select Retry.',
        retryable: true,
      });
      setStatusAnnouncement('Network error while summarizing document.');
      requestAnimationFrame(() => errorBannerRef.current?.focus());
    }
  }, [clearTimers, contentHash, depth, focusNote, metadata, stagedFile, status]);

  const handleCancelProcessing = useCallback(() => {
    abortControllerRef.current?.abort();
    clearTimers();
    setStatus(stagedFile ? 'staged' : 'idle');
    setProgressPercent(0);
    setStageMessage('');
    setStatusAnnouncement('Processing cancelled.');
  }, [clearTimers, stagedFile]);

  const handleClearFile = useCallback(() => {
    abortControllerRef.current?.abort();
    clearTimers();
    setStagedFile(null);
    setMetadata(null);
    setContentHash('');
    setResult(null);
    setErrorState(null);
    setExchanges([]);
    setFocusNote('');
    setStatus('idle');
    setStatusAnnouncement('Document removed.');
    requestAnimationFrame(() => fileInputRef.current?.focus());
  }, [clearTimers]);

  // Allow Escape key to cancel active processing or dismiss recoverable errors
  useEffect(() => {
    if (status !== 'processing' && status !== 'error') return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      if (status === 'processing') {
        handleCancelProcessing();
      } else if (status === 'error') {
        setErrorState(null);
        setStatus(stagedFile ? 'staged' : 'idle');
        setStatusAnnouncement('Error dismissed.');
        requestAnimationFrame(() => fileInputRef.current?.focus());
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleCancelProcessing, stagedFile, status]);

  const handleResetWorkspace = useCallback(() => {
    sessionCacheRef.current.clear();
    handleClearFile();
  }, [handleClearFile]);

  const handleHeaderAction = useCallback(() => {
    if (stagedFile || result) {
      handleResetWorkspace();
    }
    const workspaceEl = document.getElementById('workspace');
    workspaceEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => {
      fileInputRef.current?.click();
    }, 150);
  }, [handleResetWorkspace, result, stagedFile]);

  return (
    <div className="flex min-h-screen flex-col">
        <Header
          onSelectNewDocument={handleHeaderAction}
          hasActiveDocument={Boolean(stagedFile || result)}
        />

        {/* Polite screen-reader announcer for state transitions */}
        <div aria-live="polite" aria-atomic="true" className="sr-only">
          {statusAnnouncement}
        </div>

        <main
          id="main-content"
          className="mx-auto w-full max-w-[1200px] flex-1 px-4 pt-8 pb-16 sm:px-6 lg:px-8"
        >
          {/* Concise Editorial Hero */}
          <section
            id="workspace"
            aria-labelledby="hero-heading"
            className="mb-8 space-y-3"
          >
            <h1
              id="hero-heading"
              className="font-display max-w-3xl text-3xl font-bold tracking-tight text-slate-950 sm:text-4xl [text-wrap:balance]"
            >
              Understand lengthy PDFs in seconds, without losing the facts.
            </h1>
            <p className="max-w-2xl text-base leading-relaxed text-slate-600">
              Upload a PDF or Office document to generate a grounded executive summary, section highlights, extracted metrics, and document-only Q&amp;A—with strict file validation and zero server storage.
            </p>
          </section>

          {/* 2-Column Workspace */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-stretch">
            {/* Left Column: Intake & Configuration */}
            <div className="lg:col-span-5">
              <DocumentUploader
                fileInputRef={fileInputRef}
                stagedFile={stagedFile}
                metadata={metadata}
                depth={depth}
                focusNote={focusNote}
                isProcessing={status === 'processing'}
                onFileSelected={(file) => void handleFileSelected(file)}
                onDepthChange={setDepth}
                onFocusNoteChange={setFocusNote}
                onSummarize={() => void handleSummarize()}
                onClearFile={handleClearFile}
              />
            </div>

            {/* Right Column: Live Output Surface (Single Elevation) */}
            <div className="lg:col-span-7">
              <div className="h-full min-h-[480px] rounded-xl border border-slate-200 bg-white">
                {status === 'processing' && metadata && (
                  <ProcessingStatus
                    filename={metadata.sanitizedFilename}
                    stageMessage={stageMessage}
                    progressPercent={progressPercent}
                    onCancel={handleCancelProcessing}
                  />
                )}

                {status === 'error' && errorState && (
                  <section
                    ref={errorBannerRef}
                    tabIndex={-1}
                    role="alert"
                    aria-live="assertive"
                    aria-labelledby="error-panel-heading"
                    className="space-y-5 p-6 sm:p-8 focus:outline-none"
                  >
                    <div className="flex items-start gap-3">
                      <AlertCircle
                        className="mt-0.5 h-6 w-6 text-red-700 shrink-0"
                        aria-hidden="true"
                      />
                      <div className="space-y-1.5">
                        <p className="text-xs font-semibold text-red-700">
                          Action required
                        </p>
                        <h2
                          id="error-panel-heading"
                          className="font-display text-xl font-semibold text-slate-950"
                        >
                          {errorState.title}
                        </h2>
                        <p className="text-sm leading-relaxed text-slate-800">
                          {errorState.message}
                        </p>
                        {errorState.recoveryHint && (
                          <p className="text-sm text-slate-600">
                            <span className="font-medium text-slate-800">
                              Next step:{' '}
                            </span>
                            {errorState.recoveryHint}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-5">
                      {errorState.retryable && stagedFile && (
                        <button
                          type="button"
                          onClick={() => void handleSummarize()}
                          className="inline-flex min-h-[42px] items-center justify-center rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-800 whitespace-nowrap cursor-pointer"
                        >
                          Retry Summarization
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setErrorState(null);
                          setStatus(stagedFile ? 'staged' : 'idle');
                          fileInputRef.current?.click();
                        }}
                        className="inline-flex min-h-[42px] items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                      >
                        Choose Another File
                      </button>
                    </div>
                  </section>
                )}

                {status === 'completed' && result && stagedFile && (
                  <SummaryViewer
                    file={stagedFile}
                    summary={result.summary}
                    metadata={result.metadata}
                    depth={result.depth}
                    processingMs={result.processingMs}
                    cached={result.cached}
                    exchanges={exchanges}
                    onNewExchange={(ex) => setExchanges((prev) => [ex, ...prev])}
                    onReset={handleResetWorkspace}
                  />
                )}

                {(status === 'idle' || status === 'staged') && (
                  <section
                    aria-labelledby="output-ready-heading"
                    className="flex h-full flex-col justify-start gap-8 p-6 sm:p-8"
                  >
                    <div className="space-y-3">
                      <p className="text-xs font-medium text-slate-600">
                        {status === 'staged'
                          ? 'Document verified · Ready to summarize'
                          : 'Waiting for a document'}
                      </p>
                      <h2
                        id="output-ready-heading"
                        className="font-display text-xl font-semibold text-slate-900"
                      >
                        {status === 'staged' && metadata
                          ? `Ready to analyze ${metadata.sanitizedFilename}`
                          : 'Your structured summary will appear here'}
                      </h2>
                      <p className="max-w-xl text-sm leading-relaxed text-slate-600">
                        {status === 'staged'
                          ? 'Review your summary depth or add an optional focus area on the left, then select Summarize Document to begin.'
                          : 'Select any readable PDF, Word, Excel, or PowerPoint file—or click one of the built-in sample PDFs on the left to inspect a full end-to-end summary.'}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 gap-6 border-t border-slate-100 pt-6 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2 text-slate-900">
                          <BookOpen className="h-4 w-4 text-blue-700 shrink-0" aria-hidden="true" />
                          <h3 className="text-sm font-semibold">Executive &amp; Section Synthesis</h3>
                        </div>
                        <p className="text-xs leading-relaxed text-slate-600">
                          Captures the core argument, page-referenced section summaries, and stated conclusions without unnecessary fluff.
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2 text-slate-900">
                          <FileSearch className="h-4 w-4 text-blue-700 shrink-0" aria-hidden="true" />
                          <h3 className="text-sm font-semibold">Exact Data &amp; Grounded Q&amp;A</h3>
                        </div>
                        <p className="text-xs leading-relaxed text-slate-600">
                          Extracts key numbers, dates, and percentages into a scannable table and lets you ask document-only follow-up questions.
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2 text-slate-900">
                          <ShieldCheck className="h-4 w-4 text-blue-700 shrink-0" aria-hidden="true" />
                          <h3 className="text-sm font-semibold">Hardened File Validation</h3>
                        </div>
                        <p className="text-xs leading-relaxed text-slate-600">
                          Detects spoofed extensions, corrupted archives, empty files, oversized documents, and password-protected PDFs before inference.
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2 text-slate-900">
                          <CheckCircle2 className="h-4 w-4 text-blue-700 shrink-0" aria-hidden="true" />
                          <h3 className="text-sm font-semibold">Honest Limitation Reporting</h3>
                        </div>
                        <p className="text-xs leading-relaxed text-slate-600">
                          Clearly distinguishes full reads from visual-assisted scanned reads and lists missing context instead of inventing answers.
                        </p>
                      </div>
                    </div>
                  </section>
                )}
              </div>
            </div>
          </div>

          <TransparencySection />
        </main>

        <footer className="border-t border-slate-200 bg-white">
          <div className="mx-auto flex max-w-[1200px] flex-col gap-2 px-4 py-6 text-xs text-slate-600 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
            <p className="font-medium text-slate-800">
              Simple PDF Summarizer
            </p>
            <p>
              Transient in-memory processing · Supports PDF, DOCX, XLSX, PPTX up to 15 MB · Verify critical figures against source pages.
            </p>
          </div>
        </footer>
      </div>
  );
}
