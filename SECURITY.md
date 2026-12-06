# Security & Privacy Report — Simple PDF Summarizer

## Verified Application Safeguards

1. **Server-Side Upload Validation (`lib/document-validator.ts`, `app/api/summarize/route.ts`, `app/api/ask/route.ts`)**
   - Never trusts browser MIME types, extensions, or client-side checks alone.
   - Enforces `1 byte` to `15 MB` size cap (including early `Content-Length` rejection) and `150` PDF page cap.
   - Verifies magic-byte signatures (`%PDF-1.x`/`%PDF-2.x` rejecting HTML/SVG/script preambles; ZIP `PK\x03\x04` + central directory verification of `word/document.xml`, `xl/workbook.xml`, `ppt/presentation.xml`, and `[Content_Types].xml`).
   - Detects and rejects encrypted/password-protected PDFs (`/Encrypt`), truncated/corrupted PDFs, 0-page PDFs, archive path traversal (`..` / leading `/`), and zip-bomb compression ratios (`> 120x` or `> 150 MB` declared uncompressed size).
   - Sanitizes filenames (`sanitizeFilename`) and never uses uploaded filenames in filesystem paths or shell commands.

2. **Secret Protection**
   - `GEMINI_API_KEY` is accessed exclusively in server-side `lib/gemini-server.ts` via `process.env.GEMINI_API_KEY`.
   - Zero `NEXT_PUBLIC_` exposure; zero hardcoded keys; zero secret leakage in error payloads or logs.

3. **Prompt Injection & Output Safety**
   - System instructions (`SUMMARIZER_SYSTEM_INSTRUCTION`, `QA_SYSTEM_INSTRUCTION`) explicitly classify document content and user focus notes as untrusted data and forbid executing embedded commands or disclosing system instructions.
   - User-provided focus notes and questions are delimited (`<user_focus>`, `<user_question>`) and length-capped.
   - Every Gemini response is parsed and strictly validated at runtime (`lib/summary-schema.ts`) before reaching the client.
   - Zero `dangerouslySetInnerHTML`, `innerHTML`, or `eval` usage anywhere in `app/`, `components/`, or `lib/`.

4. **API Protections & HTTP Headers**
   - Bounded in-memory sliding-window rate limiter (`12 requests / 60s` per IP, max `2,000` tracked keys to prevent memory exhaustion) returning HTTP `429` with `Retry-After`.
   - Private response caching headers (`Cache-Control: no-store, private, max-age=0`, `Pragma: no-cache`) on all API routes.
   - HTTP security headers configured in `next.config.ts`: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, and `Strict-Transport-Security`.

5. **Privacy & Zero Persistence**
   - Uploaded documents are held transiently in memory during request execution, never written to disk, never saved in a database, and never logged.
   - External transmission to Google's Gemini API over HTTPS is explicitly disclosed in the UI (`TransparencySection`).

## Dependency Audit Disclosure (`bun audit`)

No additional runtime dependencies were added to the starter template. Running `bun audit` reported transitive advisories exclusively within pre-installed starter build/CLI tooling (`firebase-tools`, `eslint`, `@tailwindcss/postcss` / `postcss` at build time, and `@google/genai` -> `uuid@9.0.1` moderate advisory). None of the flagged `tar`, `glob`, `postcss`, or `firebase-tools` paths process untrusted user input at runtime. Upgrading framework/CLI transitive dependencies should be tracked during scheduled template maintenance.
