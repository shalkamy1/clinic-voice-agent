import type { Metadata } from 'next';
import { PatientsPage } from '@/components/patients';

export const metadata: Metadata = { title: 'المرضى' };

export default function Page() {
  return <PatientsPage />;
}
