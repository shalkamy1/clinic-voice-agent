'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/api/client';
import type { Patient, PatientPage, PatientStatus } from '@/api/types';
import { count, instantLabel, patientStatusWords, patientsWord } from '@/lib/words';
import { useData } from './dashboard';
import { PatientForm } from './patient-form';
import { PhoneNumber } from './phone-number';

const PAGE = 50;
const WAIT_MS = 250;

interface Search {
  query: string;
  status: PatientStatus | null;
  page: number;
}
/** Kept while the site is open, for coming back from a patient. Never in the address: it can hold a name. */
let last: Search = { query: '', status: null, page: 1 };
export const searchFor = (query: string) => {
  last = { query, status: null, page: 1 };
};

const visit = (patient: Patient) =>
  patient.nextAppointmentAt
    ? `الجاي ${instantLabel(patient.nextAppointmentAt)}`
    : patient.lastAppointmentAt
      ? `آخر ميعاد ${instantLabel(patient.lastAppointmentAt)}`
      : '';

export function PatientsPage() {
  const router = useRouter();
  const [search, setSearch] = useState(last);
  const [asked, setAsked] = useState(last);
  const [adding, setAdding] = useState(false);
  const change = (next: Partial<Search>) => {
    last = { ...search, page: 1, ...next };
    setSearch(last);
    if (next.query === undefined) setAsked(last);
  };
  useEffect(() => {
    const timer = setTimeout(() => setAsked(search), WAIT_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const { data, error } = useData(`patients ${JSON.stringify(asked)}`, (signal) => api.searchPatients(asked, signal));
  // The old list stays until the new one arrives, so that it does not blink at every letter.
  const [shown, setShown] = useState<PatientPage>();
  if (data && data !== shown) setShown(data);
  const list = data ?? shown;
  const pages = list ? Math.max(1, Math.ceil(list.total / PAGE)) : 1;

  return (
    <>
      <div className="mb-20 flex flex-wrap items-center justify-between gap-12">
        <h1 className="text-30">المرضى</h1>
        <button type="button" className="button button-main" onClick={() => setAdding(true)}>
          مريض جديد
        </button>
      </div>

      <div role="search" className="mb-12 flex flex-wrap items-end gap-12">
        <div className="w-full max-w-form min-w-0 flex-1 basis-1/2">
          <label htmlFor="patient-search" className="mb-4 block text-14 text-ink-2">
            الاسم أو الرقم
          </label>
          <input
            id="patient-search"
            type="search"
            dir="auto"
            className="field"
            autoComplete="off"
            maxLength={80}
            value={search.query}
            onChange={(event) => change({ query: event.target.value })}
          />
        </div>
        <div>
          <label htmlFor="patient-status" className="mb-4 block text-14 text-ink-2">
            الحالة
          </label>
          <select
            id="patient-status"
            className="field"
            value={search.status ?? ''}
            onChange={(event) => change({ status: (event.target.value || null) as PatientStatus | null })}
          >
            <option value="">الكل</option>
            {Object.entries(patientStatusWords).map(([status, word]) => (
              <option key={status} value={status}>
                {word}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p role="status" className="mb-12 text-14 text-ink-3">
        {error ? 'مش عارفين نجيب المرضى. بنحاول تاني كل 3 ثواني.' : list ? count(list.total, patientsWord) : 'بنجيب المرضى'}
      </p>

      {list && list.total === 0 && (
        <p className="box p-16 text-ink-2">
          {asked.query || asked.status
            ? 'مفيش مريض بالبحث ده. جرّب جزء من الاسم أو من الرقم.'
            : 'مفيش مرضى لسه. أول حجز، بالتليفون أو باليد، بيضيف المريض هنا.'}
        </p>
      )}
      {list && list.patients.length > 0 && (
        <ul className="box overflow-clip" aria-label="المرضى">
          {list.patients.map((patient) => (
            <li key={patient.id} className="border-line-soft not-first:border-t">
              <Link
                href={`/patients/${patient.id}`}
                className="grid min-h-line grid-cols-[1fr_auto] content-center gap-x-16 px-16 py-12 hover:bg-raised focus-visible:-outline-offset-2 desk:grid-cols-[3fr_2fr_2fr_4fr]"
              >
                <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{patient.name}</span>
                <span className="text-ink-2">
                  <PhoneNumber value={patient.phone} />
                </span>
                <span className={patient.status === 'needs_follow_up' ? 'font-medium' : 'text-ink-2'}>
                  {patientStatusWords[patient.status]}
                </span>
                <span className="text-ink-3 max-desk:col-span-2">{visit(patient)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <nav aria-label="صفحات القايمة" className="mt-12 flex items-center justify-center gap-16">
          <button type="button" className="button button-plain" disabled={search.page <= 1} onClick={() => change({ page: search.page - 1 })}>
            اللي قبلها
          </button>
          <span className="text-14 text-ink-2">
            صفحة {search.page} من {pages}
          </span>
          <button type="button" className="button button-plain" disabled={search.page >= pages} onClick={() => change({ page: search.page + 1 })}>
            اللي بعدها
          </button>
        </nav>
      )}
      {adding && <PatientForm onClose={() => setAdding(false)} onSaved={({ id }) => router.push(`/patients/${id}`)} />}
    </>
  );
}
