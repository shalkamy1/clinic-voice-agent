import type { Metadata } from 'next';
import Link from 'next/link';
import { arabic, ResultsReport } from '@/components/results';

export const metadata: Metadata = { title: arabic.title };

export default function Page() {
  return (
    <ResultsReport
      report={arabic}
      links={
        <>
          <Link className="link" href="/">
            صفحة البداية
          </Link>
          <Link className="link" href="/en/results" lang="en" hrefLang="en">
            English
          </Link>
        </>
      }
    />
  );
}
