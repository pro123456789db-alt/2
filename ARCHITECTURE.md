# Architecture — Simple PDF Summarizer

## Layer Separation

| Layer | Files | Responsibility |
| --- | --- | --- |
| **App Entry & Layout** | `app/layout.tsx`, `app/page.tsx`, `app/globals.css` | Server Component shell, Google Fonts (`Plus Jakarta Sans`, `DM Sans`, `JetBrains Mono`), metadata, focus-visible and reduced-motion base CSS. |
| **UI Components** | `components/Header.tsx`, `components/DocumentUploader.tsx`, `components/ProcessingStatus.tsx`, `components/SummaryViewer.tsx`, `components/DocumentQA.tsx`, `components/TransparencySection.tsx`, `components/SummarizerWorkspace.tsx` | Accessible presentation, WAI-ARIA tablist, keyboard navigation, `AbortController` cancellation, and state transitions. Zero `@google/genai` imports on the client. |
| **Document Validation** | `lib/document-validator.ts`, `lib/constants.ts`, `lib/types.ts` | Zero-dependency binary inspection for PDF (`%PDF-`, `obj`/`endobj`, `%%EOF`, `/Encrypt`, page counts, text-layer heuristic) and OOXML (`.docx`/`.xlsx`/`.pptx` ZIP central directory, required XML entry check, zip-bomb & traversal defense), plus filename sanitization. |
| **AI Pipeline & Hardening** | `lib/gemini-server.ts`, `lib/summarizer-prompts.ts`, `lib/summary-schema.ts` | Server-only `@google/genai` client (`gemini-4-hydrogen`), strict system/data separation for prompt-injection defense, JSON `responseSchema`, controlled transient retries (max 2), 60s timeout, and runtime output validation/sanitization. |
| **Efficiency & Abuse Protection** | `lib/rate-limit.ts`, `lib/client-cache.ts`, `lib/export-utils.ts` | Bounded sliding-window rate limiter, in-memory browser LRU deduplication cache (max 5 entries, RAM-only), SHA-256 hashing, and Markdown/text export with immediate `URL.revokeObjectURL` cleanup. |
| **Server API Routes** | `app/api/summarize/route.ts`, `app/api/ask/route.ts` | Multipart upload parsing, Content-Length pre-check, rate limiting, server-side binary validation, transient in-memory inference, private `no-store` headers, and safe error responses. |
| **Test & Sample Fixtures** | `lib/sample-pdfs.ts`, `tests/*.test.ts` | Spec-compliant deterministic PDF 1.4 generator and 26 automated `node:test` unit, edge-case, security, and API integration tests. |

## Data Flow

1. User selects a local file or built-in sample PDF in `DocumentUploader`.
2. Client executes `validateDocumentBuffer` in memory for immediate feedback before any network traffic.
3. On submit, `SummarizerWorkspace` checks `SessionSummaryCache` by `(sha256, depth, focusNote)` to prevent duplicate inference.
4. On cache miss, client posts `FormData` to `POST /api/summarize` with an `AbortController` signal.
5. Server enforces sliding-window rate limiting, checks Content-Length, re-runs `validateDocumentBuffer` on raw bytes, and invokes `summarizeDocumentWithGemini` transiently in memory.
6. Model JSON output passes through `parseAndValidateSummary` before being returned with `Cache-Control: no-store, private, max-age=0`.
7. Client renders validated plain text via React text nodes (no raw HTML injection) and moves focus to the summary heading.
