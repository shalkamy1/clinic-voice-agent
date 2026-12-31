import type { Metadata } from 'next';
import { HistoryPage } from '@/components/account';

export const metadata: Metadata = { title: 'محادثة قديمة' };

export default async function Page({ params }: PageProps<'/patient/history/[id]'>) {
  return <HistoryPage id={(await params).id} />;
}
