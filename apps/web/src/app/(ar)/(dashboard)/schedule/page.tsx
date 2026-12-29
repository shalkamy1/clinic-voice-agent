import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SchedulePage } from '@/components/schedule';

export const metadata: Metadata = { title: 'المواعيد' };

export default function Page() {
  return (
    <Suspense>
      <SchedulePage />
    </Suspense>
  );
}
