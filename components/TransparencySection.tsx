import { memo } from 'react';
import { MAX_FILE_SIZE_LABEL, MAX_PAGE_COUNT } from '@/lib/constants';

export const TransparencySection = memo(function TransparencySection() {
  return (
    <div className="mt-16 space-y-16 border-t border-slate-200 pt-14">
      <section id="how-it-works" aria-labelledby="how-it-works-heading" className="space-y-8">
        <div className="max-w-2xl space-y-2">
          <h2
            id="how-it-works-heading"
            className="font-display text-2xl font-bold tracking-tight text-slate-900"
          >
            How document summarization works
          </h2>
          <p className="text-base text-slate-600">
            Every file passes through local pre-inspection, server-side binary validation, and schema-verified summarization before results are displayed.
          </p>
        </div>

        <ol className="grid grid-cols-1 gap-8 md:grid-cols-2 lg:grid-cols-4">
          <li className="space-y-2 border-t border-slate-200 pt-4">
            <p className="font-mono text-xs font-medium text-blue-700 tabular-nums">
              01
            </p>
            <h3 className="font-display text-base font-semibold text-slate-900">
              Binary &amp; structure check
            </h3>
            <p className="text-sm leading-relaxed text-slate-600">
              Verifies file magic bytes, PDF header and EOF structure, encryption flags, page limits, and OOXML archive integrity rather than trusting extensions.
            </p>
          </li>

          <li className="space-y-2 border-t border-slate-200 pt-4">
            <p className="font-mono text-xs font-medium text-blue-700 tabular-nums">
              02
            </p>
            <h3 className="font-display text-base font-semibold text-slate-900">
              Prompt-isolated analysis
            </h3>
            <p className="text-sm leading-relaxed text-slate-600">
              Document content is strictly separated from system instructions so text inside untrusted files cannot override grounding rules or application behavior.
            </p>
          </li>

          <li className="space-y-2 border-t border-slate-200 pt-4">
            <p className="font-mono text-xs font-medium text-blue-700 tabular-nums">
              03
            </p>
            <h3 className="font-display text-base font-semibold text-slate-900">
              Grounded structured output
            </h3>
            <p className="text-sm leading-relaxed text-slate-600">
              Extracts executive summaries, section highlights, exact metrics, and conclusions while explicitly flagging unreadable sections or missing evidence.
            </p>
          </li>

          <li className="space-y-2 border-t border-slate-200 pt-4">
            <p className="font-mono text-xs font-medium text-blue-700 tabular-nums">
              04
            </p>
            <h3 className="font-display text-base font-semibold text-slate-900">
              Verified &amp; exportable
            </h3>
            <p className="text-sm leading-relaxed text-slate-600">
              Validates the AI response schema at runtime, renders safe plain text without raw HTML injection, and supports clean Markdown or text export.
            </p>
          </li>
        </ol>
      </section>

      <section
        id="privacy-and-limits"
        aria-labelledby="privacy-limits-heading"
        className="grid grid-cols-1 gap-10 border-t border-slate-200 pt-12 lg:grid-cols-2"
      >
        <div className="space-y-4">
          <h2
            id="privacy-limits-heading"
            className="font-display text-xl font-bold tracking-tight text-slate-900"
          >
            Privacy &amp; data handling
          </h2>
          <dl className="space-y-4 text-sm">
            <div className="space-y-1">
              <dt className="font-semibold text-slate-900">Zero server storage</dt>
              <dd className="text-slate-600 leading-relaxed">
                Uploaded files are processed transiently in server memory only and are never written to disk, saved in a database, or logged. API responses are marked <code className="font-mono text-xs text-slate-800">no-store, private</code>.
              </dd>
            </div>
            <div className="space-y-1">
              <dt className="font-semibold text-slate-900">External AI processing disclosure</dt>
              <dd className="text-slate-600 leading-relaxed">
                When you click Summarize Document or Ask, your validated document bytes are transmitted securely over HTTPS from this server to Google&apos;s Gemini API to generate the summary. Avoid uploading regulated secrets unless authorized by your organization.
              </dd>
            </div>
            <div className="space-y-1">
              <dt className="font-semibold text-slate-900">Session-only caching</dt>
              <dd className="text-slate-600 leading-relaxed">
                To avoid duplicate network calls on identical settings, up to 5 summaries are cached strictly in browser memory for your current tab and cleared immediately when you click New Document or close the tab.
              </dd>
            </div>
          </dl>
        </div>

        <div className="space-y-4">
          <h2 className="font-display text-xl font-bold tracking-tight text-slate-900">
            Supported formats &amp; honest limitations
          </h2>
          <dl className="space-y-4 text-sm">
            <div className="space-y-1">
              <dt className="font-semibold text-slate-900">Supported files &amp; limits</dt>
              <dd className="text-slate-600 leading-relaxed">
                PDF (<code className="font-mono text-xs text-slate-800">.pdf</code>), Word (<code className="font-mono text-xs text-slate-800">.docx</code>), Excel (<code className="font-mono text-xs text-slate-800">.xlsx</code>), and PowerPoint (<code className="font-mono text-xs text-slate-800">.pptx</code>) up to <span className="font-mono tabular-nums font-medium text-slate-800">{MAX_FILE_SIZE_LABEL}</span> and <span className="font-mono tabular-nums font-medium text-slate-800">{MAX_PAGE_COUNT}</span> PDF pages.
              </dd>
            </div>
            <div className="space-y-1">
              <dt className="font-semibold text-slate-900">Rejected edge cases</dt>
              <dd className="text-slate-600 leading-relaxed">
                Password-protected or encrypted PDFs, empty 0-byte files, truncated/corrupted archives, and files whose binary signature does not match their extension are rejected safely with recovery steps.
              </dd>
            </div>
            <div className="space-y-1">
              <dt className="font-semibold text-slate-900">Scanned PDFs &amp; AI verification</dt>
              <dd className="text-slate-600 leading-relaxed">
                Image-only or scanned PDFs are flagged automatically and analyzed visually. Always verify critical legal, medical, or financial figures against the original source pages.
              </dd>
            </div>
          </dl>
        </div>
      </section>
    </div>
  );
});
