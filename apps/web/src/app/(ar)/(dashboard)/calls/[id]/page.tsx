import type { Metadata } from 'next';
import { CallPage } from '@/components/calls';

export const metadata: Metadata = { title: 'مكالمة' };

export default async function Page({ params }: PageProps<'/calls/[id]'>) {
  return <CallPage id={(await params).id} />;
}
