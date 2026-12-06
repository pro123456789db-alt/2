# Performance Benchmarks — Simple PDF Summarizer

All benchmarks below were executed directly in this workspace environment (Node.js V8 runtime, Next.js 15 production `next build`, and headless Chromium via `playwright-cli`).

---

## 1. Before vs. After: PDF Structural Validation (`validateDocumentBuffer`)

Deterministic fixtures generated via `buildValidPdfBytes` + comment padding to exact byte targets; measured after warmup using `performance.now()` and `process.memoryUsage().heapUsed`.

| Fixture | Size | Pages | Before (Full `TextDecoder` + 7 RegExes) | After (Single-Pass V8 SIMD `indexOf(0x2f)`) | Speedup | Heap Delta (Before → After) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `small_3p` | `2.5 KB` | `3` | `4.37 ms` | **`0.04 ms`** | **109.3x faster** | `0.00 MB` → **`0.00 MB`** |
| `medium_50p` | `55.8 KB` | `50` | `5.43 ms` | **`0.19 ms`** | **28.6x faster** | `+4.80 MB` → **`0.00 MB`** |
| `large_140p_10mb` | `9,958.1 KB` | `140` | `329.80 ms` | **`4.39 ms`** | **75.1x faster** | `+19.35 MB` → **`0.00 MB`** |

### Performance Regression Guard
Enforced continuously in `tests/reliability-security-perf.test.ts` (`performance regression guard: 10 MB / 140-page PDF validates in under 50 ms`).

---

## 2. Production JavaScript & CSS Bundle Analysis (`next build`)

Measured from `.next/static` compiled production assets using Node.js `zlib.gzipSync`:

| Asset | Purpose | Raw Size | Gzipped Size | Notes |
| :--- | :--- | :---: | :---: | :--- |
| `chunks/app/page-*.js` | Initial workspace UI | `49.55 KB` | **`15.72 KB`** | Lean first paint; `motion/react` removed |
| `chunks/615.*.js` | Deferred `SummaryViewer` + `DocumentQA` + Export | `18.54 KB` | **`5.47 KB`** | Code-split via `next/dynamic`; 0 KB on initial load |
| `css/*.css` | Tailwind CSS v4 stylesheet | `41.77 KB` | **`7.36 KB`** | Includes native `prefers-reduced-motion` rules |
| Framework + React 19 + Runtime + Polyfills | Shared Next.js chunks | `761.22 KB` | `239.87 KB` | Standard Next.js 15 / React 19 runtime |
| **Total Production Static JS (all chunks)** | Entire app (initial + lazy) | `871.08 KB` | **`268.42 KB`** | Zero extra third-party PDF/UI bloat added |

---

## 3. Live Browser Web Vitals & E2E Latency (Headless Chromium)

Measured on `http://localhost:3000` using `NavigationTiming` and `PerformanceObserver`:

| Metric | Measured Value |
| :--- | :---: |
| Time to First Byte (TTFB) | **`92.5 ms`** |
| DOMContentLoaded | **`157.5 ms`** |
| First Paint (FP) | **`560.0 ms`** |
| First Contentful Paint (FCP) | **`560.0 ms`** |
| Largest Contentful Paint (LCP) | **`560.0 ms`** |
| Cumulative Layout Shift (CLS) | **`0.0000`** |
| Full Page Load (`loadEventEnd`) | **`935.2 ms`** |
| Live 3-Page Sample PDF Summarization (`/api/summarize`) | **`14.2 s`** (upstream Gemini multimodal inference) |
| Identical Repeat Submission (`SessionSummaryCache` RAM hit) | **`< 100 ms`** (0 network requests) |

---

## 4. Reproducing These Benchmarks

```bash
# 1. Run full unit + security + performance regression test suite with V8 coverage
npx --yes tsx --test --experimental-test-coverage \
  tests/document-validator.test.ts \
  tests/summary-schema.test.ts \
  tests/rate-limit-and-cache.test.ts \
  tests/export-and-api.test.ts \
  tests/reliability-security-perf.test.ts

# 2. Build production bundle and inspect gzipped chunk sizes
npm run build
```
