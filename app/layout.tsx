import type { Metadata } from 'next';
import { Plus_Jakarta_Sans, DM_Sans, JetBrains_Mono } from 'next/font/google';
import './globals.css';

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-display',
  display: 'swap',
});

const dmSans = DM_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Simple PDF Summarizer — Grounded Document Intelligence',
  description:
    'Transform lengthy PDF and office documents into accurate, grounded, accessible summaries with strict file validation and privacy-first processing.',
  openGraph: {
    title: 'Simple PDF Summarizer — Grounded Document Intelligence',
    description:
      'Transform lengthy PDF and office documents into accurate, grounded, accessible summaries with strict file validation and privacy-first processing.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Simple PDF Summarizer — Grounded Document Intelligence',
    description:
      'Transform lengthy PDF and office documents into accurate, grounded, accessible summaries with strict file validation and privacy-first processing.',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${plusJakarta.variable} ${dmSans.variable} ${jetbrainsMono.variable}`}
    >
      <body
        suppressHydrationWarning
        className="min-h-screen bg-slate-50 font-sans text-slate-900 antialiased selection:bg-blue-100 selection:text-blue-950"
      >
        {children}
      </body>
    </html>
  );
}
