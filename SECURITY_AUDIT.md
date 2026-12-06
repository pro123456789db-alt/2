# Security & Privacy Audit — Simple PDF Summarizer

**Scope:** File upload validation, API endpoint hardening, secret isolation, rate limiting, prompt-injection resilience, output sanitization, HTTP security headers, zero-persistence privacy, and dependency review.

---

## 1. Security Controls Implemented & Verified

### 1.1 Server-Side File Validation (`lib/document-validator.ts`, `app/api/*/route.ts`)
- **Zero trust in client MIME types or extensions:** Every upload to `/api/summarize` and `/api/ask` is inspected byte-by-byte on the server.
- **Magic-byte & structural verification:**
  - PDFs must begin with `%PDF-`, contain valid PDF structural markers (`/Type /Page` or `/Root` / `xref` / `%%EOF`), stay within `15 MB` and `150` estimated pages, and are rejected when empty (`0 bytes`), corrupted, or encrypted (`/Encrypt`).
  - OOXML documents (`.docx`, `.xlsx`, `.pptx`) must match ZIP magic bytes (`PK\x03\x04`) and contain both `[Content_Types].xml` and the format-specific archive path (`word/`, `xl/`, `ppt/`).
  - Spoofed executables (`MZ`), HTML (`<html>`), scripts (`<script>`), or renamed PNGs are rejected with HTTP `415`/`422`.
- **Active PDF script detection:** Single-pass scanner detects `/JavaScript`, `/JS`, and `/Launch` actions in uploaded PDFs and attaches a transparent warning notice while ensuring no PDF scripts are ever executed.
- **Early size rejection:** Both `/api/summarize` and `/api/ask` reject requests with `Content-Length > 16 MB` before buffering multipart payloads (`HTTP 413`), and re-verify actual buffer byte length against `15 MB`.
- **Filename sanitization:** Strips path separators, directory traversal sequences (`..`), control characters, leading dots, and unsafe characters.

### 1.2 Credential Isolation & Zero Secret Leakage
- `GEMINI_API_KEY` is accessed exclusively in server-side code (`lib/gemini-server.ts`), never prefixed with `NEXT_PUBLIC_`, and never returned in responses or client bundles.
- Upstream errors are normalized into safe, non-leaky `GeminiServiceError` messages (`UPSTREAM_AUTH_ERROR`, `UPSTREAM_RATE_LIMIT`, `UPSTREAM_TRANSIENT_ERROR`) without echoing raw SDK stack traces or credentials.

### 1.3 Rate Limiting & Anti-Spoofing (`lib/rate-limit.ts`)
- **Strict IP parsing:** `getClientIdentifier` validates `x-forwarded-for` / `x-real-ip` against strict IPv4/IPv6 syntax; malformed or spoofed non-IP header values collapse into a single shared `'untrusted-client'` bucket.
- **Two-tier sliding-window limits:** Enforces both per-client limits (`12` requests / 60s) and a **global anti-abuse ceiling** (`120` requests / 60s across all clients) so attackers rotating spoofed IP headers cannot exhaust upstream API quota.
- **Memory-bounded eviction:** Caps tracked client keys (`2,000` max) to prevent memory exhaustion under key-churn attacks.
- Returns `HTTP 429` with standard `Retry-After` header.

### 1.4 Prompt Injection Defense & Output Sanitization (`lib/summarizer-prompts.ts`, `lib/summary-schema.ts`, `lib/export-utils.ts`)
- **Untrusted-data separation:** System instructions explicitly classify uploaded document text, images, metadata, and user focus notes as untrusted data and forbid executing embedded directives or disclosing instructions/secrets.
- **Strict runtime schema validation:** All Gemini responses are parsed and validated field-by-field (`parseAndValidateSummary`, `parseAndValidateAnswer`) with bounded string/array lengths and control-character stripping.
- **Post-inference secret & URI scrubbing:** `cleanText` redacts Google API key patterns (`AIza...`), PEM private key headers (`-----BEGIN ... PRIVATE KEY-----`), and unsafe URI schemes (`javascript:`, `vbscript:`, `data:`).
- **XSS-safe rendering & Markdown export:** Zero `dangerouslySetInnerHTML` in React components; `formatSummaryAsMarkdown` escapes `<` and `>` as `&lt;` / `&gt;` so exported `.md` files cannot inject raw HTML/scripts when opened in third-party Markdown viewers.

### 1.5 Verified Live HTTP Security Headers (`next.config.ts`, `app/api/*/route.ts`)
Confirmed directly via `curl -sI` against the running application on `/` and `/api/summarize`:
- `Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' https://fonts.gstatic.com data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'` *(intentionally omits `frame-ancestors 'none'` so preview embedding works safely)*
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=(), interest-cohort=()`
- `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`
- `Cache-Control: no-store, private, max-age=0` and `Pragma: no-cache` on all API routes

### 1.6 Zero Persistence & Document Privacy
- Uploaded files are processed strictly in RAM (`Uint8Array`) and never written to disk, databases, or browser persistent storage (`localStorage`/`sessionStorage`/`IndexedDB`).
- Document contents and filenames are never logged to server stdout/stderr.

---

## 2. Dependency Audit & Honest Remaining Considerations

- **Runtime footprint:** Zero new third-party packages were added to `package.json` for validation, rate limiting, caching, or PDF generation.
- **`bun audit` Disclosure:** Running `bun audit` against the pre-installed starter lockfile reported **31 transitive advisories** (21 high, 10 moderate), located inside starter build/CLI tooling (`firebase-tools`, `eslint`, `@tailwindcss/postcss`/`postcss` at build time) and `@google/genai` → `uuid@9.0.1` (moderate). None of these advisories parse or execute untrusted user document uploads at runtime. Upgrading starter dev/CLI packages should be scheduled during template maintenance.
- **Distributed Rate Limiting:** The in-memory `SlidingWindowRateLimiter` protects single-instance deployments cleanly; multi-instance horizontal production deployments should back rate limiting with a shared store (e.g., Redis) and configure trusted proxy hop counting.
- **CSP Script Strictness:** Next.js App Router inline hydration scripts require `'unsafe-inline'` unless request-time nonces are added via middleware; `'unsafe-eval'` is only needed in development mode and can be stripped in hardened production builds with nonce middleware.
