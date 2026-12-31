'use client';

import Link from 'next/link';
import { type FormEvent, type ReactNode, useState } from 'react';
import { api, ApiError } from '@/api/client';
import type { Appointment, PatientDetail, PatientNote } from '@/api/types';
import { callOutcome, errorWords, instantLabel, patientStatusWords, roleWords, sourceWords } from '@/lib/words';
import { AppointmentDialog, type Paper } from './appointment-dialog';
import { CallbackRow } from './callbacks';
import { useDashboard, useData } from './dashboard';
import { FormField } from './form-field';
import { PatientForm } from './patient-form';
import { searchFor } from './patients';
import { PhoneNumber } from './phone-number';

function Part({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-12 text-21">
        {title}
      </h2>
      {children}
    </section>
  );
}
const Nothing = ({ children }: { children: ReactNode }) => <p className="text-ink-2">{children}</p>;
const ROW = 'flex min-h-line w-full flex-wrap items-center gap-x-16 px-16 py-12 text-start hover:bg-raised focus-visible:-outline-offset-2';

function Appointments({ list, onOpen }: { list: Appointment[]; onOpen?: (appointment: Appointment) => void }) {
  return (
    <ul className="box overflow-clip">
      {list.map((appointment) => {
        const words = (
          <>
            <span className="font-medium">{instantLabel(appointment.startsAt)}</span>
            <span className="min-w-0 flex-1 text-ink-2 [overflow-wrap:anywhere]">{appointment.doctorNameAr}</span>
            {appointment.status === 'cancelled' && <span className="text-ink-3">اتلغى</span>}
          </>
        );
        return (
          <li key={appointment.id} className="border-line-soft not-first:border-t">
            {onOpen ? (
              <button type="button" className={ROW} onClick={() => onOpen(appointment)}>
                {words}
              </button>
            ) : (
              <p className={ROW.replace(' hover:bg-raised', '')}>{words}</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Notes({ patientId, notes }: { patientId: string; notes: PatientNote[] }) {
  const { refresh } = useDashboard();
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (!text.trim()) return setError('اكتب الملاحظة الأول.');
    setSaving(true);
    setError(undefined);
    try {
      await api.addNote(patientId, text.trim());
      setText('');
      refresh();
    } catch (reason) {
      setError(errorWords(reason instanceof ApiError ? reason : new ApiError('network')));
    }
    setSaving(false);
  };
  return (
    <>
      <form noValidate onSubmit={(event) => void save(event)} className="mb-16">
        <FormField
          id="note"
          label="ملاحظة جديدة"
          error={error}
          hint="للمواعيد والتواصل بس. متكتبش أي معلومة طبية هنا."
        >
          {(field) => (
            <textarea
              {...field}
              rows={3}
              dir="auto"
              className="field h-auto resize-y py-8"
              maxLength={500}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setError(undefined);
              }}
            />
          )}
        </FormField>
        <button className="button button-plain mt-12" disabled={saving}>
          {saving ? 'بنحفظ' : 'احفظ الملاحظة'}
        </button>
      </form>
      {notes.length === 0 ? (
        <Nothing>مفيش ملاحظات لسه.</Nothing>
      ) : (
        <ul>
          {notes.map((note) => (
            <li key={note.id} className="border-t border-line py-12">
              <p dir="auto" className="[overflow-wrap:anywhere] whitespace-pre-wrap">
                {note.text}
              </p>
              <p className="text-13 text-ink-3">
                {roleWords[note.role]}، {instantLabel(note.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Record({ detail }: { detail: PatientDetail }) {
  const { patient, upcoming, earlier, calls, callbacks, notes } = detail;
  const { now } = useDashboard();
  const doctors = useData('settings', api.settings).data?.doctors.map(({ doctor }) => doctor);
  const [paper, setPaper] = useState<Paper | null>(null);
  const [correcting, setCorrecting] = useState(false);
  return (
    <>
      <div className="mb-24 flex flex-wrap items-start justify-between gap-x-32 gap-y-12">
        <div className="min-w-0">
          <h1 className="text-30 [overflow-wrap:anywhere]">{patient.name}</h1>
          <p className="flex flex-wrap items-center gap-x-16">
            <a className="link" href={`tel:${patient.phone}`}>
              <PhoneNumber value={patient.phone} />
            </a>
            <span className="font-medium">{patientStatusWords[patient.status]}</span>
          </p>
          <p className="text-14 text-ink-3">
            {sourceWords[patient.source]} {instantLabel(patient.createdAt)}
          </p>
          {patient.possibleDuplicate && (
            <div className="mt-8 text-14">
              <p>في مريض تاني على نفس الرقم وبنفس الاسم الأول، فممكن يكون نفس الشخص.</p>
              <Link href="/patients" className="link" onClick={() => searchFor(patient.phone)}>
                شوف اللي على الرقم ده
              </Link>
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-12">
          <button type="button" className="button button-main" onClick={() => setPaper({ kind: 'new', doctorId: undefined, date: now.date, patient })}>
            احجز ميعاد
          </button>
          <button type="button" className="button button-plain" onClick={() => setCorrecting(true)}>
            عدّل الاسم أو الرقم
          </button>
        </div>
      </div>

      <div className="grid gap-32 desk:grid-cols-[minmax(0,1fr)_var(--spacing-aside)]">
        <div className="flex min-w-0 flex-col gap-32">
          {callbacks.length > 0 && (
            <Part id="requests" title="مستني مكالمة">
              <ul className="box overflow-clip">
                {callbacks.map((callback) => (
                  <CallbackRow key={callback.id} callback={callback} />
                ))}
              </ul>
            </Part>
          )}
          <Part id="upcoming" title="المواعيد الجاية">
            {upcoming.length > 0 ? (
              <Appointments list={upcoming} onOpen={(appointment) => setPaper({ kind: 'change', appointment })} />
            ) : (
              <Nothing>مفيش مواعيد جاية.</Nothing>
            )}
          </Part>
          <Part id="calls" title="المكالمات">
            {calls.length > 0 ? (
              <ul className="box overflow-clip">
                {calls.map((call) => (
                  <li key={call.id} className="border-line-soft not-first:border-t">
                    <Link href={`/calls/${call.id}`} className={ROW}>
                      <span>{instantLabel(call.startedAt)}</span>
                      <span className={`font-medium ${call.result === 'emergency' ? 'text-alarm' : ''}`}>{callOutcome(call)}</span>
                      <span className="w-full text-ink-2 [overflow-wrap:anywhere]">{call.summary}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <Nothing>مفيش مكالمات للمريض ده.</Nothing>
            )}
          </Part>
          <Part id="earlier" title="المواعيد السابقة">
            {earlier.length > 0 ? <Appointments list={earlier} /> : <Nothing>مفيش مواعيد سابقة.</Nothing>}
          </Part>
        </div>
        <Part id="notes" title="ملاحظات المكتب">
          <Notes patientId={patient.id} notes={notes} />
        </Part>
      </div>

      {paper && doctors && (
        <AppointmentDialog key={paper.kind === 'change' ? paper.appointment.id : 'new'} paper={paper} doctors={doctors} onClose={() => setPaper(null)} />
      )}
      {correcting && <PatientForm old={patient} onClose={() => setCorrecting(false)} onSaved={() => setCorrecting(false)} />}
    </>
  );
}

export function PatientRecord({ id }: { id: string }) {
  const { data, error } = useData(`patient ${id}`, (signal) => api.patient(id, signal));
  return (
    <>
      <Link href="/patients" className="link">
        كل المرضى
      </Link>
      {data ? (
        <Record detail={data} />
      ) : (
        <>
          <h1 className="mb-12 text-30">صفحة مريض</h1>
          <p role="status">
            {!error
              ? 'بنفتح صفحة المريض'
              : error.code === 'not_found' || error.code === 'validation_failed'
                ? 'المريض ده مش موجود في نسختك. ارجع لكل المرضى واختار منهم.'
                : 'مش عارفين نفتح صفحة المريض. بنحاول تاني كل 3 ثواني.'}
          </p>
        </>
      )}
    </>
  );
}
