import type { Metadata } from 'next';
import { FollowUpPage } from '@/components/follow-up-page';

export const metadata: Metadata = { title: 'المتابعة' };

export default function Page() {
  return <FollowUpPage />;
}
