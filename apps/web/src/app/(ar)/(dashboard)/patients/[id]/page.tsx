import type { Metadata } from 'next';
import { PatientRecord } from '@/components/patient-record';

// Not the name of the patient, which would stay in the history of the browser.
export const metadata: Metadata = { title: 'صفحة مريض' };

export default async function Page({ params }: PageProps<'/patients/[id]'>) {
  return <PatientRecord id={(await params).id} />;
}
