'use client';

import { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';

interface ProcessingStatusProps {
  filename: string;
  stageMessage: string;
  progressPercent: number;
  onCancel: () => void;
}

export function ProcessingStatus({
  filename,
  stageMessage,
  progressPercent,
  onCancel,
}: ProcessingStatusProps) {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - start) / 1000));
    }, 500);
    return () => clearInterval(timer);
  }, []);

  const clampedProgress = Math.max(5, Math.min(99, Math.round(progressPercent)));

  return (
    <section
      aria-labelledby="processing-heading"
      aria-busy="true"
      className="flex flex-col justify-between gap-6 p-6 sm:p-8"
    >
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2
              id="processing-heading"
              className="font-display text-xl font-semibold text-slate-900"
            >
              Analyzing document
            </h2>
            <p className="text-sm text-slate-600 break-words">
              Processing <span className="font-medium text-slate-900">{filename}</span>
            </p>
          </div>
          <span
            className="font-mono text-sm font-medium text-slate-700 tabular-nums shrink-0"
            aria-label={`Elapsed time ${elapsedSeconds} seconds`}
          >
            {elapsedSeconds}s
          </span>
        </div>

        {/* Accessible progress bar */}
        <div className="space-y-2">
          <div
            role="progressbar"
            aria-label="Document summarization progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={clampedProgress}
            className="h-2 w-full overflow-hidden rounded-full bg-slate-100"
          >
            <div
              className="h-full rounded-full bg-blue-700 transition-transform duration-300 ease-out origin-left"
              style={{ transform: `scaleX(${clampedProgress / 100})` }}
            />
          </div>

          <div
            aria-live="polite"
            aria-atomic="true"
            className="flex items-center justify-between gap-4 text-sm text-slate-700"
          >
            <span className="inline-flex items-center gap-2">
              <Loader2
                className="h-4 w-4 animate-spin text-blue-700 motion-reduce:animate-none shrink-0"
                aria-hidden="true"
              />
              <span>{stageMessage}</span>
            </span>
            <span className="font-mono text-xs text-slate-600 tabular-nums">
              {clampedProgress}%
            </span>
          </div>
        </div>
      </div>

      {/* Structural skeleton preview matching summary layout */}
      <div aria-hidden="true" className="space-y-4 border-t border-slate-100 pt-6">
        <div className="h-4 w-1/3 rounded bg-slate-100" />
        <div className="space-y-2">
          <div className="h-3.5 w-full rounded bg-slate-100" />
          <div className="h-3.5 w-11/12 rounded bg-slate-100" />
          <div className="h-3.5 w-4/5 rounded bg-slate-100" />
        </div>
        <div className="space-y-2 pt-2">
          <div className="h-4 w-1/4 rounded bg-slate-100" />
          <div className="h-3.5 w-10/12 rounded bg-slate-100" />
          <div className="h-3.5 w-9/12 rounded bg-slate-100" />
        </div>
      </div>

      <div className="flex items-center justify-between gap-4 border-t border-slate-100 pt-5">
        <p className="text-xs text-slate-600">
          You can cancel at any time to stop the request and release memory.
        </p>
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <X className="h-4 w-4" aria-hidden="true" />
          <span>Cancel</span>
        </button>
      </div>
    </section>
  );
}
