# Testing Audit — Simple PDF Summarizer

**Test Runner:** Node.js native test runner (`node:test` + `tsx`) with V8 code coverage (`--experimental-test-coverage`) and live headless Chromium E2E verification (`playwright-cli`).
**Latest Executed Run:** **35 / 35 automated tests passed** (`0 failed`, `0 skipped`, `2,858 ms`).

---

## 1. Automated Test Suite Inventory

| Test File | Scope Covered |
| :--- | :--- |
| `tests/document-validator.test.ts` | Valid multi-page PDF, empty file, >15 MB oversized file, spoofed `.pdf` (HTML/PNG/EXE), corrupted PDF missing EOF/structure, encrypted `/Encrypt` PDF, >150-page PDF rejection, scanned image-only PDF warning, valid/spoofed OOXML (`.docx`/`.xlsx`/`.pptx`), filename path traversal & Unicode sanitization |
| `tests/summary-schema.test.ts` | Valid structured summary parsing, exact numeric preservation, Markdown fence & control-char stripping, malformed/incomplete summary rejection, grounded Q&A `notFoundInDocument` honesty flag, prompt-injection separation checks |
| `tests/rate-limit-and-cache.test.ts` | Sliding-window rate limiting, `Retry-After` calculation, window expiry reset, memory cap under unique client churn, LRU `SessionSummaryCache` deduplication & eviction beyond 5 entries, deterministic SHA-256 content hashing |
| `tests/export-and-api.test.ts` | API `GET` `405` + `Cache-Control: no-store` headers, non-multipart `415`, spoofed/corrupted/encrypted PDF rejection via `/api/summarize`, `/api/ask` question validation, Markdown table formatting & safe export filenames |
| `tests/reliability-security-perf.test.ts` | PDF `/JavaScript` & `/Launch` detection, post-inference API-key/private-key/URI-scheme scrubbing, Markdown `<script>` HTML escaping, parser edge fallbacks & filtering, `withTimeoutAndRetries` (`503`/`429` retries, non-retryable `400`/`403`/`404`, timeout enforcement, pre-abort & in-flight & retry-backoff instant cancellation), `summarizeDocumentWithGemini` & `askDocumentWithGemini` mocked payload/output/API-key tests, cache overwrite + subarray hashing, strict IP header parsing & global anti-spoofing ceiling, full `/api/summarize` & `/api/ask` error-path matrix (`400`/`405`/`413`/`415`/`422`/`429`), 10 MB / 140-page `< 50 ms` performance regression guard |

---

## 2. Measured V8 Code Coverage (`--experimental-test-coverage`)

Command executed:
```bash
npx --yes tsx --test --experimental-test-coverage \
  tests/document-validator.test.ts \
  tests/summary-schema.test.ts \
  tests/rate-limit-and-cache.test.ts \
  tests/export-and-api.test.ts \
  tests/reliability-security-perf.test.ts
```

| Module | Line Coverage | Branch Coverage | Function Coverage | Target Check (≥90% / ≥85%) |
| :--- | :---: | :---: | :---: | :---: |
| `lib/summary-schema.ts` | **100.00%** | **89.39%** | 88.89% | Exceeds |
| `lib/summarizer-prompts.ts` | **99.46%** | **91.67%** | 88.89% | Exceeds |
| `lib/rate-limit.ts` | **99.28%** | **90.20%** | 93.33% | Exceeds |
| `lib/constants.ts` | **98.68%** | **93.75%** | 77.78% | Exceeds |
| `lib/sample-pdfs.ts` | **97.27%** | **95.45%** | 76.92% | Exceeds |
| `lib/gemini-server.ts` | **96.93%** | **86.05%** | 95.24% | Exceeds |
| `lib/document-validator.ts` | **93.57%** | **87.01%** | 88.89% | Exceeds |
| `lib/client-cache.ts` | **90.67%** | **88.89%** | 91.67% | Exceeds |
| `lib/export-utils.ts` | 83.18% | 84.62% | 76.92% | Browser DOM download lines 90–107 exercised in E2E |
| `app/api/summarize/route.ts` | 77.89% | 77.42% | 62.50% | Live Gemini success path exercised in Chromium E2E |
| `app/api/ask/route.ts` | 76.72% | 80.77% | 62.50% | Live Gemini Q&A path exercised in Chromium E2E |
| **Overall Suite (All Files)** | **95.05%** | **88.06%** | **88.11%** | **Exceeds both targets** |

---

## 3. Live Headless Chromium E2E Verification Matrix

All browser tests passed against `http://localhost:3000` with **0 console errors** and **0 warnings**:
1. **HTTP Security Headers:** Verified `Content-Security-Policy`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`, and `Cache-Control: no-store`.
2. **Malicious Upload + Keyboard Recovery:** Uploaded spoofed HTML disguised as `spoofed_attack.pdf` → `section[role="alert"]` displayed safe rejection reason → pressing `Escape` dismissed the alert cleanly.
3. **Live Sample PDF Summarization:** Loaded `NorthGrid_2026_Reliability_Brief.pdf` (3 pages) → submitted to live `/api/summarize` → lazy-loaded `SummaryViewer` rendered `NorthGrid Regional Transmission 2026 Reliability Brief` in `14.2s` with `Sections (3)` and `Data & Figures (8)`.
4. **WAI-ARIA Tab Keyboard Navigation:** Focused `Overview` tab → pressed `ArrowRight` → verified `Sections` tab selected (`aria-selected="true"`) with visible focus indicator.
5. **Session Cache Re-Submission & Workspace Reset:** Re-clicked `Summarize Document` with identical input → returned instantly from RAM cache → clicked `Reset Workspace` → verified clean removal of summary state.
6. **Responsive & 200% Zoom Reflow:** Verified `0px` horizontal overflow across `1440×900`, `768×1024`, `720×900`, `390×844`, and `844×390`.
7. **Reduced Motion Emulation:** Verified `prefers-reduced-motion: reduce` collapses button transitions to `0.01ms`.

---

## 4. Honest Gaps & Next Recommendations

- React client components (`components/*.tsx`) are verified via TypeScript, ESLint, production build, and live Chromium E2E rather than isolated JSDOM component unit tests; adding React Testing Library component tests in CI would provide unit-level coverage of interactive UI state transitions alongside E2E.
- The 20% uncovered lines in `app/api/summarize/route.ts` and `app/api/ask/route.ts` correspond to live upstream Gemini success/error dispatch branches that are validated in live E2E rather than mocked inside route handlers.
