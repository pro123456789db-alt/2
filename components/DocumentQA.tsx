'use client';

import { useEffect, useState, useRef } from 'react';
import { AlertCircle, Loader2, Send } from 'lucide-react';
import { MAX_QUESTION_LENGTH } from '@/lib/constants';
import type { AskApiResponse, QAExchange } from '@/lib/types';

interface DocumentQAProps {
  file: File;
  suggestedQuestions: string[];
  exchanges: QAExchange[];
  onNewExchange: (exchange: QAExchange) => void;
}

export function DocumentQA({
  file,
  suggestedQuestions,
  exchanges,
  onNewExchange,
}: DocumentQAProps) {
  const [question, setQuestion] = useState('');
  const [isAsking, setIsAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  async function submitQuestion(textToAsk: string) {
    const trimmed = textToAsk.trim();
    if (trimmed.length < 3 || isAsking) {
      if (trimmed.length < 3) {
        setError('Enter a question of at least 3 characters.');
      }
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setError(null);
    setIsAsking(true);

    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('question', trimmed);

      const response = await fetch('/api/ask', {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      });

      const payload = (await response.json()) as AskApiResponse;
      if (!response.ok || !payload.ok) {
        const message = !payload.ok
          ? payload.error
          : 'Unable to answer that question right now.';
        setError(message);
        return;
      }

      onNewExchange({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        question: trimmed,
        result: payload.result,
        processingMs: payload.processingMs,
        timestamp: new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        }),
      });
      setQuestion('');
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      setError('Network error while asking the document. Please try again.');
    } finally {
      setIsAsking(false);
    }
  }

  function handleFormSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void submitQuestion(question);
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h3 className="font-display text-base font-semibold text-slate-900">
          Ask grounded questions about this document
        </h3>
        <p className="text-sm text-slate-600">
          Answers are restricted strictly to facts present in your uploaded file. If a detail is not in the document, the assistant will say so explicitly.
        </p>
      </div>

      {suggestedQuestions.length > 0 && exchanges.length === 0 && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-slate-600">
            Suggested questions from this document
          </p>
          <div className="flex flex-wrap gap-2">
            {suggestedQuestions.map((sq) => (
              <button
                key={sq}
                type="button"
                disabled={isAsking}
                onClick={() => {
                  setQuestion(sq);
                  void submitQuestion(sq);
                }}
                className="min-h-[38px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-left text-xs font-medium text-slate-800 transition-colors hover:border-blue-300 hover:bg-blue-50/50 disabled:opacity-50 cursor-pointer"
              >
                {sq}
              </button>
            ))}
          </div>
        </div>
      )}

      <form onSubmit={handleFormSubmit} className="space-y-2" noValidate>
        <label
          htmlFor="document-question-input"
          className="block text-sm font-medium text-slate-800"
        >
          Your question
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="document-question-input"
            type="text"
            value={question}
            maxLength={MAX_QUESTION_LENGTH}
            onChange={(e) => {
              setQuestion(e.target.value);
              if (error) setError(null);
            }}
            placeholder="e.g., What key risks or deadlines are mentioned in Section 2?"
            aria-describedby="question-helper"
            disabled={isAsking}
            className="min-h-[44px] flex-1 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-500 focus:border-blue-700 disabled:bg-slate-50"
          />
          <button
            type="submit"
            disabled={isAsking || question.trim().length < 3}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-blue-700 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isAsking ? (
              <>
                <Loader2
                  className="h-4 w-4 animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
                <span>Checking…</span>
              </>
            ) : (
              <>
                <Send className="h-4 w-4" aria-hidden="true" />
                <span>Ask</span>
              </>
            )}
          </button>
        </div>
        <div
          id="question-helper"
          className="flex items-center justify-between text-xs text-slate-600"
        >
          <span>Press Enter to ask. Responses include section or page references.</span>
          <span className="font-mono tabular-nums">
            {question.length}/{MAX_QUESTION_LENGTH}
          </span>
        </div>
      </form>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-900"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 text-red-700 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <div aria-live="polite" className="space-y-5">
        {exchanges.length === 0 ? (
          <p className="border-t border-slate-100 pt-5 text-sm text-slate-600">
            No questions asked yet for this document. Pick a suggested question above or ask your own.
          </p>
        ) : (
          <ol className="divide-y divide-slate-200 border-t border-slate-200">
            {exchanges.map((item) => (
              <li key={item.id} className="space-y-3 py-5 first:pt-5">
                <div className="flex items-baseline justify-between gap-4">
                  <p className="text-sm font-semibold text-slate-900">
                    Q: {item.question}
                  </p>
                  <span className="font-mono text-xs text-slate-600 tabular-nums shrink-0">
                    {item.timestamp} · {(item.processingMs / 1000).toFixed(1)}s
                  </span>
                </div>

                {item.result.notFoundInDocument && (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
                    Not found in document: The uploaded file does not contain enough evidence to answer this directly.
                  </p>
                )}

                <p className="text-sm leading-relaxed text-slate-800 whitespace-pre-line">
                  {item.result.answer}
                </p>

                {item.result.citations.length > 0 && (
                  <div className="space-y-1 text-xs text-slate-600">
                    <span className="font-semibold text-slate-700">
                      Source references:
                    </span>{' '}
                    <span>{item.result.citations.join(' · ')}</span>
                  </div>
                )}

                <p className="text-xs text-slate-600">{item.result.confidenceNote}</p>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
