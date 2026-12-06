# Security Summary

Simple PDF Summarizer handles untrusted user-uploaded documents and sends them to an AI summarization service, so we built defense-in-depth protections across file upload validation, server-side secret isolation, abuse prevention, prompt-injection containment, safe rendering/export, and zero-storage privacy.

### What Is Protected

- **Strict Server-Side File Validation (`lib/document-validator.ts`, `app/api/summarize/route.ts`, `app/api/ask/route.ts`):** Every upload is inspected by binary file signature and internal structure on the server—never trusting client file extensions or MIME headers. Oversized requests (`> 16 MB` declared `Content-Length` or `> 15 MB` actual bytes), empty files, spoofed HTML/executables/images, corrupted or password-protected PDFs, and documents exceeding 150 estimated pages are rejected before reaching the AI model. Uploaded PDFs containing embedded `/JavaScript`, `/JS`, or `/Launch` actions are flagged transparently and never executed.
- **Private API Key Isolation & Safe Error Handling (`lib/gemini-server.ts`):** The Gemini API key is read exclusively from server-side `process.env.GEMINI_API_KEY`, never exposed in browser bundles, and upstream failures are translated into safe user-facing messages without leaking internal stack traces or credentials.
- **Anti-Abuse Rate Limiting (`lib/rate-limit.ts`):** Both `/api/summarize` and `/api/ask` enforce a sliding-window rate limit per validated IPv4/IPv6 client plus a global request ceiling so attackers rotating spoofed `x-forwarded-for` headers cannot exhaust upstream API capacity. Memory usage is bounded to prevent client-key churn attacks.
- **Prompt-Injection Defenses & Output Scrubbing (`lib/summarizer-prompts.ts`, `lib/summary-schema.ts`, `lib/export-utils.ts`):** Uploaded document contents and optional user focus notes are explicitly framed as untrusted data. All AI JSON responses are validated against strict length-bounded schemas, scrubbed of secret-like tokens (`AIza...`, PEM private key headers) and unsafe URI schemes (`javascript:`, `vbscript:`, `data:`), rendered exclusively through safe React text nodes (no raw HTML injection), and HTML-escaped (`&lt;` / `&gt;`) when exported to Markdown.
- **Browser Security Headers & Zero Storage (`next.config.ts`, `app/api/*/route.ts`):** Every response serves an iframe-compatible `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and `Strict-Transport-Security`. API routes send `Cache-Control: no-store, private, max-age=0` and keep files strictly in memory—never writing document contents to disk, logs, or browser storage.

### Remaining Environment Considerations

- Pre-installed starter build/CLI tooling (`firebase-tools`, `eslint`, `@tailwindcss/postcss`) and `@google/genai`'s transitive `uuid@9.0.1` account for 31 advisories reported by `bun audit`; none run against untrusted user document uploads at runtime, and keeping starter tooling updated on future template refreshes is recommended.
- If deployed across multiple load-balanced server instances, moving the in-memory sliding-window rate limiter to a shared store (such as Redis) will enforce limits consistently across nodes.

---

## PoC Verification

All security protections above were verified with automated tests and live browser/HTTP checks against the running application:

| Check | Attack / Abuse Scenario Tested | Observed Behavior | Status |
| :--- | :--- | :--- | :---: |
| **Spoofed PDF Upload (API + Browser)** | Submitted HTML payload (`<html><script>alert(1)</script></html>`) disguised as `spoofed_attack.pdf` with `application/pdf` MIME type | Rejected immediately on both client and server (`HTTP 415`/`422`); displayed safe `section[role="alert"]` notice; zero script execution | Verified |
| **Oversized Upload Early Rejection** | Sent `POST /api/summarize` and `POST /api/ask` with `Content-Length: 25 MB` and actual `> 15 MB` file buffers | Rejected with `HTTP 413 FILE_TOO_LARGE` before AI processing | Verified |
| **Active PDF Script Detection** | Uploaded PDF containing `/OpenAction << /S /JavaScript /JS (app.alert(1)) >>` | Flagged with explicit script-action warning; zero execution | Verified |
| **Spoofed IP Header Rotation & Rate Limiting** | Sent non-IP `x-forwarded-for` tokens, 13 burst requests from one IP, and requests rotating unique IPs past global ceiling | Malformed IPs collapsed to `'untrusted-client'`; burst and global rotation blocked with `HTTP 429` and `Retry-After` header | Verified |
| **Output Secret Scrubbing & Markdown XSS Escaping** | Fed model output containing a Google API key pattern, PEM header, `javascript:`/`data:` schemes, and `<script>alert(1)</script>` | Key tokens replaced with `[redacted-key]`, unsafe schemes blocked as `[blocked-scheme]:`, and exported Markdown escaped to `&lt;script&gt;` | Verified |
| **Live HTTP Security Headers** | Inspected live `curl -sI` responses from `/` and `/api/summarize` | Confirmed `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`, and `Cache-Control: no-store, private, max-age=0` | Verified |
