import type { Metadata } from 'next';
import { CallsPage } from '@/components/calls';

export const metadata: Metadata = { title: 'المكالمات' };

export default function Page() {
  return <CallsPage />;
}
