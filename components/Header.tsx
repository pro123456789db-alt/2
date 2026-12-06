'use client';

interface HeaderProps {
  onSelectNewDocument: () => void;
  hasActiveDocument: boolean;
}

export function Header({
  onSelectNewDocument,
  hasActiveDocument,
}: HeaderProps) {
  return (
    <>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-blue-700 focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-white focus:shadow-md"
      >
        Skip to main content
      </a>

      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-3 px-4 py-3 sm:gap-6 sm:px-6 lg:gap-8 lg:px-8">
          {/* Zone 1: Single-line brand wordmark */}
          <a
            href="#workspace"
            className="font-display text-base font-bold tracking-tight text-slate-900 sm:text-lg whitespace-nowrap shrink-0"
          >
            Simple PDF Summarizer
          </a>

          {/* Zone 2: Clean single-line text links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
          >
            <a
              href="#workspace"
              className="py-1 transition-colors hover:text-slate-950 hover:underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              Workspace
            </a>
            <a
              href="#how-it-works"
              className="py-1 transition-colors hover:text-slate-950 hover:underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              How It Works
            </a>
            <a
              href="#privacy-and-limits"
              className="py-1 transition-colors hover:text-slate-950 hover:underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              Privacy &amp; Limits
            </a>
          </nav>

          {/* Zone 3: Single primary action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={onSelectNewDocument}
              className="inline-flex min-h-[40px] items-center justify-center rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 sm:px-4 sm:text-sm whitespace-nowrap shrink-0 cursor-pointer"
            >
              {hasActiveDocument ? 'New Document' : 'Upload Document'}
            </button>
          </div>
        </div>
      </header>
    </>
  );
}
