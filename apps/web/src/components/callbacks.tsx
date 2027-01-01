'use client';

import { TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { api, ApiError } from '@/api/client';
import type { Callback, CallbackStatus } from '@/api/types';

type CallbackItem = Callback & { patientId?: string | null };
import { turnSoundOn, useSoundOn } from '@/lib/sound';
import { ago, callbackStatusWords, errorWords, reasonWords } from '@/lib/words';
import { useDashboard } from './dashboard';
import { PhoneNumber } from './phone-number';

function useStatusChange(callback: Callback) {
  const { refresh } = useDashboard();
  const [error, setError] = useState<string | null>(null);
  const change = async (status: CallbackStatus) => {
    setError(null);
    try {
      await api.setCallbackStatus(callback.id, status);
      refresh();
    } catch (reason) {
      setError(errorWords(reason instanceof ApiError ? reason : new ApiError('network')));
    }
  };
  return { change, error };
}

const nameOf = (callback: Callback) => callback.name ?? 'متصل من غير اسم';

function StatusPicker({ callback, change }: { callback: Callback; change: (status: CallbackStatus) => Promise<void> }) {
  return (
    <select
      aria-label={`حالة طلب ${nameOf(callback)}`}
      className="h-touch rounded-field border border-ink-3 bg-sheet px-8 text-14 text-ink"
      value={callback.status}
      onChange={(event) => void change(event.target.value as CallbackStatus)}
    >
      {Object.entries(callbackStatusWords).map(([status, word]) => (
        <option key={status} value={status}>
          {word}
        </option>
      ))}
    </select>
  );
}

function Contact({ callback, linkPatient = false }: { callback: CallbackItem; linkPatient?: boolean }) {
  return (
    <span className="flex flex-wrap items-center gap-x-16 text-14">
      {callback.phone ? (
        <a className="link" href={`tel:${callback.phone}`}>
          <PhoneNumber value={callback.phone} />
        </a>
      ) : (
        <span className="text-ink-3">مفيش رقم</span>
      )}
      {linkPatient && callback.patientId && (
        <Link className="link" href={`/patients/${callback.patientId}`}>
          صفحة المريض
        </Link>
      )}
      <Link className="link" href={`/calls/${callback.callId}`}>
        المكالمة
      </Link>
    </span>
  );
}

function NewEmergency({ callback }: { callback: Callback }) {
  const { nowMs } = useDashboard();
  const { change, error } = useStatusChange(callback);
  return (
    <li className="rounded-box bg-alarm p-16 text-white [&_:focus-visible]:outline-white">
      <p className="flex items-center gap-8 font-semibold">
        <TriangleAlert aria-hidden className="size-icon shrink-0" strokeWidth={1.5} />
        احتمال طوارئ، {ago(callback.createdAt, nowMs)}
      </p>
      <p className="mt-4 mb-12 [overflow-wrap:anywhere]">
        {nameOf(callback)}: {callback.summary}
      </p>
      {callback.phone ? (
        <a href={`tel:${callback.phone}`} className="button w-full bg-sheet text-alarm hover:bg-raised">
          كلمه دلوقتي <PhoneNumber value={callback.phone} />
        </a>
      ) : (
        <p className="font-medium">مفيش رقم صالح. اقرا المكالمة، يمكن قاله بطريقة تانية.</p>
      )}
      <p className="mt-4 flex flex-wrap gap-x-20">
        <button
          type="button"
          className="min-h-touch underline underline-offset-4"
          onClick={() => void change('called')}
        >
          سجّل إننا كلمناه
        </button>
        <Link className="flex min-h-touch items-center underline underline-offset-4" href={`/calls/${callback.callId}`}>
          اقرا المكالمة
        </Link>
      </p>
      {error && <p role="alert">{error}</p>}
    </li>
  );
}

export function CallbackRow({
  callback,
  box = false,
  linkPatient = false,
}: {
  callback: CallbackItem;
  box?: boolean;
  linkPatient?: boolean;
}) {
  const { nowMs } = useDashboard();
  const { change, error } = useStatusChange(callback);
  const urgent = callback.reason === 'emergency';
  return (
    <li className={box ? 'box p-16' : 'border-line-soft p-16 not-first:border-t'}>
      <p className="flex justify-between gap-8">
        <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{nameOf(callback)}</span>
        <span className="shrink-0 text-13 text-ink-3">{ago(callback.createdAt, nowMs)}</span>
      </p>
      <p className="text-14 text-ink-2 [overflow-wrap:anywhere]">
        <span className={urgent ? 'font-medium text-alarm' : undefined}>{reasonWords[callback.reason]}.</span>{' '}
        {callback.summary}
      </p>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-12">
        <Contact callback={callback} linkPatient={linkPatient} />
        <StatusPicker callback={callback} change={change} />
      </div>
      {error && (
        <p role="alert" className="mt-4 text-13 text-alarm">
          {error}
        </p>
      )}
    </li>
  );
}

function SoundNote() {
  const on = useSoundOn();
  if (on) return <p className="text-13 text-ink-3">صوت تنبيه الطوارئ شغال.</p>;
  return (
    <p className="flex flex-wrap items-center gap-x-12 text-14 text-ink-2">
      تنبيه الطوارئ من غير صوت.
      <button type="button" className="link" onClick={() => void turnSoundOn()}>
        شغّل الصوت
      </button>
    </p>
  );
}

const isUrgent = (callback: Callback) => callback.reason === 'emergency' && callback.status !== 'done';

/** Emergencies that nobody has finished. First on the page on every screen size. */
export function Emergencies({
  callbacks,
  linkPatient = false,
}: {
  callbacks: CallbackItem[] | undefined;
  linkPatient?: boolean;
}) {
  const urgent = callbacks?.filter(isUrgent) ?? [];
  return (
    <section aria-label="الطوارئ" className="flex flex-col gap-8">
      {urgent.length > 0 && (
        <ul className="flex flex-col gap-12">
          {urgent.map((callback) =>
            callback.status === 'new' ? (
              <NewEmergency key={callback.id} callback={callback} />
            ) : (
              <CallbackRow key={callback.id} callback={callback} box linkPatient={linkPatient} />
            ),
          )}
        </ul>
      )}
      <SoundNote />
    </section>
  );
}

export function CallbackList({ callbacks, failed }: { callbacks: Callback[] | undefined; failed: boolean }) {
  const waiting = callbacks?.filter((callback) => !isUrgent(callback) && callback.status !== 'done');
  const done = callbacks?.filter((callback) => callback.status === 'done') ?? [];
  return (
    <section aria-labelledby="waiting">
      <h2 id="waiting" className="mb-12 text-21">
        مستنيين مكالمة
      </h2>
      <div className="box">
        {!waiting ? (
          <p role="status" className="p-16 text-14 text-ink-3">
            {failed ? 'مش عارفين نجيب الطلبات. بنحاول تاني.' : 'بنجيب الطلبات'}
          </p>
        ) : waiting.length === 0 ? (
          <p className="p-16 text-14 text-ink-2">
            مفيش حد مستني. لما متصل يحتاج يكلم حد من العيادة، طلبه هيظهر هنا.
          </p>
        ) : (
          <ul>
            {waiting.map((callback) => (
              <CallbackRow key={callback.id} callback={callback} />
            ))}
          </ul>
        )}
        {done.length > 0 && (
          <details className="border-t border-line-soft">
            <summary className="min-h-touch px-16 py-12 text-14 text-ink-2">خلصوا ({done.length})</summary>
            <ul>
              {done.map((callback) => (
                <CallbackRow key={callback.id} callback={callback} />
              ))}
            </ul>
          </details>
        )}
      </div>
    </section>
  );
}
