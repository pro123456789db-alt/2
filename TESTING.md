# Testing & Verification Report — Simple PDF Summarizer

## Automated Test Suite (`node:test` via `tsx`)

Executed command:
```bash
npx --yes tsx --test tests/document-validator.test.ts tests/summary-schema.test.ts tests/rate-limit-and-cache.test.ts tests/export-and-api.test.ts
```

### Summary of Executed Tests
- **Total executed**: 26
- **Passed**: 26
- **Failed**: 0
- **Skipped**: 0

### Coverage Breakdown by Suite
1. **`tests/document-validator.test.ts` (12 tests)**: All 3 built-in sample PDFs, 0-byte empty file, oversized `> 15 MB` file, unsupported extensions (`.txt`, `.js`, `.exe`, `.html`), HTML/PNG spoofed as `.pdf`, truncated/corrupted PDF, encrypted `/Encrypt` PDF, 0-page PDF, `> 150`-page PDF, image-only/scanned PDF detection & warning, Unicode & path-traversal filename sanitization, authentic `.docx`/`.xlsx`/`.pptx` vs spoofed ZIP vs zip-bomb vs archive path traversal, and file size formatting.
2. **`tests/summary-schema.test.ts` (5 tests)**: Valid structured summary parsing & deduplication, markdown fence & control-character stripping, malformed/empty/incomplete AI JSON rejection, grounded Q&A validation (`notFoundInDocument`), and prompt-injection separation checks.
3. **`tests/rate-limit-and-cache.test.ts` (4 tests)**: Sliding-window quota enforcement, `retryAfterSeconds` & window reset, bounded key eviction under IP churn, in-memory LRU cache eviction (`max 5`), and SHA-256 content hash sensitivity.
4. **`tests/export-and-api.test.ts` (5 tests)**: HTTP `405` + `no-store` headers on `GET`, HTTP `415` on non-multipart `POST`, HTTP `415`/`422` on spoofed/encrypted/corrupted uploads with zero secret/stack-trace leakage, HTTP `400` on invalid Q&A question length, and Markdown table pipe-escaping & safe export filenames.

## Live Headless Browser E2E & Accessibility Verification (`playwright-cli` / Chromium)

Verified against the live running Next.js server at `http://localhost:3000`:
- **Desktop (`1440x900`)**: Zero horizontal overflow (`scrollWidth: 1440, innerWidth: 1440`), 1 `<h1>`, semantic `<header>`, `<nav>`, `<main>`, `<footer>`, skip-to-content link verified as first `Tab` focus target, 0 console errors, 0 console warnings.
- **Mobile (`390x844`)**: Zero horizontal overflow after Round 1 header fix (`scrollWidth: 390, innerWidth: 390`), compact sticky header (`< 10%` of viewport height), clean vertical reflow.
- **Spoofed PDF Error Workflow**: Uploading HTML disguised as `spoofed_report.pdf` triggered `section[role="alert"]` immediately with clear error title, explanation, recovery step, and `Choose Another File` action.
- **Live End-to-End Gemini Summarization & Grounded Q&A**: Loaded built-in `NorthGrid_2026_Reliability_Brief.pdf` (3 pages), executed live `POST /api/summarize` (`gemini-4-hydrogen`, completed in `12.3s`), verified factual preservation of exact source figures (`48,920 MW`, `7.4%`, `99.94%`, `4,120 MWh`, `26.4 GW`, `118 weeks`), verified all 4 WAI-ARIA tabs (`Overview`, `Sections (3)`, `Data & Figures (8)`, `Ask Document`) including `ArrowRight` keyboard navigation, verified live grounded Q&A (`POST /api/ask`), and verified `Reset Workspace` state cleanup.
