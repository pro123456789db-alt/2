/**
 * Deterministic, spec-compliant PDF 1.4 generator for built-in sample documents
 * and automated PDF edge-case tests. Uses pure ASCII Latin-1 encoding with valid
 * xref tables, object offsets, and Helvetica font definitions.
 */

function escapePdfString(input: string): string {
  return input
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[^\x20-\x7E]/g, ' ');
}

function wrapLines(text: string, maxChars = 78): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ' ' + word;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export interface PdfPageInput {
  heading: string;
  paragraphs: string[];
}

export function buildValidPdfBytes(
  title: string,
  pages: PdfPageInput[]
): Uint8Array {
  const objects: string[] = [];

  // 1: Catalog
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // 2: Pages (placeholder replaced once page object numbers are known)
  objects.push('');

  // 3: Helvetica font
  objects.push(
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'
  );

  const pageObjectIds: number[] = [];

  pages.forEach((page, pageIndex) => {
    const contentLines: string[] = ['BT', '/F1 15 Tf', '54 740 Td'];
    contentLines.push(`(${escapePdfString(page.heading)}) Tj`);
    contentLines.push('/F1 10.5 Tf');
    contentLines.push('0 -24 Td');
    contentLines.push('15 TL');

    for (const para of page.paragraphs) {
      const wrapped = wrapLines(para, 82);
      for (const line of wrapped) {
        contentLines.push(`(${escapePdfString(line)}) Tj T*`);
      }
      contentLines.push('0 -8 Td');
    }

    contentLines.push('0 -14 Td');
    contentLines.push(
      `(Page ${pageIndex + 1} of ${pages.length} - ${escapePdfString(title)}) Tj`
    );
    contentLines.push('ET');

    const streamBody = contentLines.join('\n');
    const contentObjId = objects.length + 1;
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${streamBody.length} >>\nstream\n${streamBody}\nendstream\nendobj\n`
    );

    const pageObjId = objects.length + 1;
    pageObjectIds.push(pageObjId);
    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );
  });

  const kidsRef = pageObjectIds.map((id) => `${id} 0 R`).join(' ');
  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${kidsRef}] /Count ${pageObjectIds.length} >>\nendobj\n`;

  let output = '%PDF-1.4\n';
  const offsets: number[] = [0];

  for (const obj of objects) {
    offsets.push(output.length);
    output += obj;
  }

  const xrefOffset = output.length;
  output += `xref\n0 ${objects.length + 1}\n`;
  output += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    output += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }

  output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  const bytes = new Uint8Array(output.length);
  for (let i = 0; i < output.length; i++) {
    bytes[i] = output.charCodeAt(i) & 0xff;
  }
  return bytes;
}

export interface SampleDocumentDefinition {
  id: string;
  label: string;
  filename: string;
  description: string;
  pageCount: number;
  buildBytes: () => Uint8Array;
}

export const SAMPLE_DOCUMENTS: readonly SampleDocumentDefinition[] = [
  {
    id: 'climate-grid-report',
    label: 'Grid Reliability Brief (3 pages)',
    filename: 'NorthGrid_2026_Reliability_Brief.pdf',
    description: 'Energy infrastructure report with quarterly metrics and capital risks.',
    pageCount: 3,
    buildBytes: () =>
      buildValidPdfBytes('NorthGrid 2026 Reliability Brief', [
        {
          heading: 'NorthGrid Regional Transmission — 2026 Reliability Brief',
          paragraphs: [
            'Executive Context: Between January 2025 and December 2025, peak winter demand across the NorthGrid balancing area grew by 7.4 percent to 48,920 MW, driven primarily by heat-pump adoption and 1,850 MW of newly interconnected data center load.',
            'System Availability: Overall transmission uptime remained at 99.94 percent, exceeding the statutory reliability threshold of 99.90 percent. However, reserve margins fell from 18.2 percent in 2024 to 14.6 percent in Q4 2025 during two multi-day polar vortex events.',
            'Key Investment Highlight: Utility-scale battery storage capacity doubled to 4,120 MWh across 19 substations, reducing peak peaker-plant dispatch costs by 41.3 million USD annually.',
          ],
        },
        {
          heading: 'Section 2: Bottlenecks, Interconnection Queue, and Outage Drivers',
          paragraphs: [
            'Interconnection Backlog: As of March 15, 2026, 312 generation and storage projects totaling 26.4 GW await final network upgrade studies. Median wait times increased from 29 months in 2023 to 41 months in 2025.',
            'Weather Resilience: Severe ice storms accounted for 62 percent of customer outage minutes (114.2 average SAIDI minutes). Undergrounding 180 miles of priority distribution feeders reduced fault rates by 78 percent in pilot counties.',
            'Transformer Supply Chain: Lead times for 345 kV high-voltage transformers remain elevated at 118 weeks, creating schedule exposure for three planned corridor upgrades slated for Q2 2027.',
          ],
        },
        {
          heading: 'Section 3: 2026–2028 Action Plan and Known Limitations',
          paragraphs: [
            'Priority Recommendations: (1) Deploy dynamic line rating sensors along 14 congested corridors by November 2026 to unlock an estimated 920 MW of transfer capacity at 12 percent of the cost of new lines. (2) Establish a regional reserve pool of six spare 345 kV transformers by Q1 2027. (3) Transition queue reviews to cluster-based engineering studies.',
            'Scope Limitation: This brief covers bulk transmission assets above 115 kV only and excludes municipal microgrid performance data for three coastal districts whose metering audit concludes in September 2026.',
          ],
        },
      ]),
  },
  {
    id: 'clinical-pilot-study',
    label: 'Clinical Pilot Summary (2 pages)',
    filename: 'CardioStep_Phase2_Pilot_Report.pdf',
    description: 'Medical pilot study with cohort outcomes, p-values, and trial limitations.',
    pageCount: 2,
    buildBytes: () =>
      buildValidPdfBytes('CardioStep Phase 2 Pilot Report', [
        {
          heading: 'CardioStep Remote Rehabilitation — Phase 2 Clinical Pilot',
          paragraphs: [
            'Study Design: A 24-week randomized, open-label pilot enrolled 240 adult patients (mean age 61.8 years, 44 percent female) following elective coronary stent placement across four community hospitals between April 2025 and October 2025.',
            'Intervention: The intervention cohort (n = 120) received wearable heart-rate coaching and biweekly nurse tele-checkins, while the control cohort (n = 120) received standard clinic-based cardiac rehabilitation referrals.',
            'Primary Outcome: Completion of at least 80 percent of prescribed exercise sessions reached 74.2 percent in the CardioStep arm versus 46.7 percent in usual care (absolute difference +27.5 percentage points, p < 0.001).',
          ],
        },
        {
          heading: 'Secondary Outcomes, Safety, and Study Caveats',
          paragraphs: [
            'Functional Capacity & Readmissions: Mean six-minute walk distance improved by 68 meters in the intervention group compared with 31 meters in control (p = 0.004). Thirty-day all-cause hospital readmissions were 4.2 percent versus 7.5 percent, a difference that did not reach statistical significance (p = 0.28).',
            'Adverse Events: No serious device-related adverse events occurred. Seven participants in the intervention arm reported mild wrist-strap skin irritation.',
            'Limitations: Follow-up was limited to 24 weeks, participants required smartphone access (excluding 14 percent of screened patients), and long-term cardiovascular mortality endpoints require a larger Phase 3 multicenter trial.',
          ],
        },
      ]),
  },
  {
    id: 'security-policy-spec',
    label: 'Zero-Trust Spec (2 pages)',
    filename: 'Enterprise_ZeroTrust_Migration_Spec.pdf',
    description: 'Engineering architecture proposal with phased milestones and budget caps.',
    pageCount: 2,
    buildBytes: () =>
      buildValidPdfBytes('Enterprise Zero-Trust Migration Spec', [
        {
          heading: 'Engineering RFC-042: Zero-Trust Internal Service Mesh Migration',
          paragraphs: [
            'Problem Statement: Legacy VPN perimeter authentication grants broad subnet reachability to 1,450 internal microservices once an engineer connects. A 2025 red-team exercise moved laterally across four staging clusters within 38 minutes using a compromised build token.',
            'Proposed Architecture: Enforce mutual TLS (mTLS) with SPIFFE workload identities across all Kubernetes clusters, replace static API keys with 15-minute short-lived OIDC tokens, and route administrative endpoints through an identity-aware proxy.',
            'Budget & Staffing: Total FY2026 implementation budget is capped at 680,000 USD, staffed by 4 platform engineers and 2 security engineers over three 10-week phases.',
          ],
        },
        {
          heading: 'Rollout Phases, Latency Budget, and Open Risks',
          paragraphs: [
            'Phase 1 (Weeks 1–10): Deploy mTLS in permissive audit mode across Tier-2 services and enforce hardware FIDO2 keys for production cluster access. Phase 2 (Weeks 11–20): Switch Tier-1 payment and identity services to strict mTLS enforcement. Phase 3 (Weeks 21–30): Retire legacy jump hosts and revoke static service tokens.',
            'Performance Constraint: End-to-end p99 request latency overhead from mTLS sidecars must remain below 4.5 milliseconds under 12,000 requests per second peak load.',
            'Open Risk: Two legacy mainframe billing adapters running on RHEL 7 cannot run modern Envoy sidecars and will require an isolated TLS terminating gateway until their scheduled Q4 2027 retirement.',
          ],
        },
      ]),
  },
];

export function createSampleFile(sample: SampleDocumentDefinition): File {
  const bytes = sample.buildBytes();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new File([copy.buffer], sample.filename, { type: 'application/pdf' });
}
