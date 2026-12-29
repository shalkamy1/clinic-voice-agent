import type { Metadata } from 'next';
import Link from 'next/link';
import { english, ResultsReport } from '@/components/results';

export const metadata: Metadata = {
  title: 'Test results | Clinic receptionist demo',
  description: 'What will be measured in the test calls of an automated clinic receptionist in Egyptian Arabic.',
};

export default function Page() {
  return (
    <ResultsReport
      report={english}
      links={
        <>
          <Link className="link" href="/" hrefLang="ar">
            Open the demo (in Arabic)
          </Link>
          <Link className="link" href="/results" lang="ar" hrefLang="ar">
            بالعربي
          </Link>
        </>
      }
    />
  );
}
