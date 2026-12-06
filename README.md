# Simple PDF Summarizer

Simple PDF Summarizer transforms lengthy PDF and Office documents (`.pdf`, `.docx`, `.xlsx`, `.pptx`) into concise, structured, grounded summaries with strict binary validation, accessible keyboard/screen-reader navigation, and zero server-side document persistence.

## Features

- **Strict Binary & Structural Validation**: Validates file size (up to 15 MB), page limits (up to 150 PDF pages), magic-byte signatures (`%PDF-` and OOXML ZIP central directory entries), encryption dictionaries (`/Encrypt`), corrupted/truncated archives, and zip-bomb compression ratios on both client and server.
- **Grounded Structured Summarization**: Powered server-side by Gemini (`gemini-4-hydrogen`) via `@google/genai` with JSON schema enforcement and runtime response validation. Produces Executive Summary, Key Takeaways, Page-Referenced Sections, Key Data & Figures table, Conclusions, and Limitations.
- **Document-Only Q&A**: Ask follow-up questions grounded strictly in the uploaded document, with source citations and explicit `notFoundInDocument` honesty reporting.
- **Built-in Sample PDFs**: Three deterministic, spec-compliant sample PDFs let evaluators test the full workflow immediately.
- **Accessible by Design**: WCAG 2.2 AA practices—skip-to-content link, semantic landmarks, labeled form controls, `aria-live` progress and alert announcements, WAI-ARIA arrow-key tab navigation, visible `focus-visible` outlines, and `prefers-reduced-motion` support.
- **Clean Export & Privacy**: Copy summary to clipboard, export to `.md` or `.txt` (with immediate `URL.revokeObjectURL` cleanup), in-memory session deduplication cache, instant `AbortController` request cancellation, and zero server storage.

## Environment Configuration

See `.env.example`:

- `GEMINI_API_KEY`: Required server-side secret for Gemini API calls (never prefixed with `NEXT_PUBLIC_`).
- `APP_URL`: Optional deployment URL injected by the hosting environment.

## Commands

```bash
npm run dev      # Start Next.js development server on port 3000
npm run build    # Type-check and compile production Next.js bundle
npm run lint     # Run ESLint across the codebase
npx --yes tsx --test tests/document-validator.test.ts tests/summary-schema.test.ts tests/rate-limit-and-cache.test.ts tests/export-and-api.test.ts
```

## Supported Limits & Honest Constraints

- **Supported formats**: `.pdf`, `.docx`, `.xlsx`, `.pptx` up to **15 MB** and **150 PDF pages**.
- **Unsupported**: Password-protected/encrypted PDFs, empty 0-byte files, corrupted/truncated PDFs, legacy binary Office formats (`.doc`, `.xls`, `.ppt`), and spoofed file extensions.
- **Scanned/Image-only PDFs**: Automatically flagged during inspection; visual reading is applied with transparent caveats about low-resolution scans or handwriting.
- **External AI Processing**: Validated document bytes are transmitted over HTTPS from the server to Google's Gemini API transiently for summarization and Q&A. No files are saved to disk or logged.
