import type { Metadata } from 'next';
import { PatientPage } from '@/components/patient';

export const metadata: Metadata = { title: 'كلّم العيادة' };

export default function Page() {
  return <PatientPage />;
}
