import type { Metadata } from 'next';
import { TotalsPage } from '@/components/totals';

export const metadata: Metadata = { title: 'الإجمالي' };

export default function Page() {
  return <TotalsPage />;
}
