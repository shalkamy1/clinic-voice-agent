'use client';

import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/api/client';
import type { CallSummary } from '@/api/types';
import { callbackStatusWords, callOutcome, clock, duration, instantLabel, reasonWords } from '@/lib/words';
import { timeOf } from '@/lib/time';
import { useDashboard, useData } from './dashboard';
import { PhoneNumber } from './phone-number';

function ChatCommand() {
  const { session } = useDashboard();
  const command = `uv run python -m clinic_ai.chat --clinic-id ${session.clinicId}`;
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied('yes');
    } catch {
      setCopied('no');
    }
  };
  return (
    <section aria-labelledby="chat" className="box mb-24 p-16">
      <h2 id="chat" className="text-21">
        كلّم موظف الاستقبال الآلي بالكتابة
      </h2>
      <p className="mt-4 mb-12 max-w-text text-ink-2">
        المكالمة بالصوت لسه ما اتعملتش. لحد وقتها، شغّل الأمر ده في الترمنال جوه فولدر{' '}
        <bdi dir="ltr">services/ai</bdi>، والمكالمة هتظهر تحت أول ما تبدأ. اكتب أسماء وأرقام من خيالك، لأن جوجل ممكن
        تستخدم الكلام المكتوب في تحسين خدماتها.
      </p>
      <div className="flex flex-wrap items-center gap-12">
        <code
          dir="ltr"
          className="block min-w-0 rounded-field border border-line bg-raised px-12 py-8 text-start font-ui text-14 [overflow-wrap:anywhere]"
        >
          {command}
        </code>
        <button type="button" className="button button-plain" onClick={() => void copy()}>
          انسخ الأمر
        </button>
        <span role="status" className="text-14 text-ok">
          {copied === 'yes' && 'اتنسخ.'}
          {copied === 'no' && 'المتصفح منع النسخ. علّم على الأمر وانسخه بإيدك.'}
        </span>
      </div>
    </section>
  );
}

function Outcome({ call }: { call: CallSummary }) {
  const urgent = call.result === 'emergency';
  return <span className={`font-medium ${urgent ? 'text-alarm' : ''}`}>{callOutcome(call)}</span>;
}

export function CallsPage() {
  const { data, error } = useData('calls', async (signal) => (await api.calls(signal)).calls);
  return (
    <>
      <h1 className="mb-20 text-30">المكالمات</h1>
      <ChatCommand />
      {!data ? (
        <p role="status" className="box p-16 text-ink-2">
          {error ? 'مش عارفين نجيب المكالمات. بنحاول تاني كل 3 ثواني.' : 'بنجيب المكالمات'}
        </p>
      ) : data.length === 0 ? (
        <p className="box p-16 text-ink-2">مفيش مكالمات لسه. ابدأ واحدة بالأمر اللي فوق.</p>
      ) : (
        <ul className="box overflow-clip" aria-label="المكالمات">
          {data.map((call) => (
            <li key={call.id} className="border-line-soft not-first:border-t">
              <Link
                href={`/calls/${call.id}`}
                className="grid min-h-line grid-cols-[1fr_auto] content-center gap-x-16 px-16 py-12 hover:bg-raised focus-visible:-outline-offset-2 desk:grid-cols-[2fr_1fr_2fr_5fr]"
              >
                <span>{instantLabel(call.startedAt)}</span>
                <span className="text-ink-3">
                  {call.durationSeconds !== null && duration(call.durationSeconds)}
                </span>
                <Outcome call={call} />
                <span className="text-ink-2 [overflow-wrap:anywhere] max-desk:col-span-2">{call.summary}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function CallPage({ id }: { id: string }) {
  const { data, error } = useData(`call ${id}`, (signal) => api.call(id, signal));
  const back = (
    <Link href="/calls" className="link">
      كل المكالمات
    </Link>
  );
  if (!data) {
    return (
      <div className="max-w-text">
        {back}
        <h1 className="mb-12 text-30">المكالمة</h1>
        <p role="status">
          {!error
            ? 'بنفتح المكالمة'
            : error.code === 'not_found' || error.code === 'validation_failed'
              ? 'المكالمة دي مش موجودة في نسختك. ارجع لكل المكالمات واختار منها.'
              : 'مش عارفين نفتح المكالمة. بنحاول تاني كل 3 ثواني.'}
        </p>
      </div>
    );
  }
  const { call, transcript, callback, confirmations } = data;
  return (
    <article className="max-w-text">
      {back}
      <h1 className="text-30">مكالمة {instantLabel(call.startedAt)}</h1>
      <p className="mb-20 text-ink-2">
        <Outcome call={call} />
        {call.durationSeconds !== null && `، ${duration(call.durationSeconds)}`}
      </p>
      {call.summary && <p className="mb-20 [overflow-wrap:anywhere]">{call.summary}</p>}

      {callback && (
        <section aria-labelledby="callback" className="mb-20 border-t border-line pt-16">
          <h2 id="callback" className="text-21">
            طلب مكالمة
          </h2>
          <p className="[overflow-wrap:anywhere]">
            {callback.name ?? 'من غير اسم'}، {callback.phone ? <PhoneNumber value={callback.phone} /> : 'من غير رقم'}.
            السبب: {reasonWords[callback.reason]}. الحالة: {callbackStatusWords[callback.status]}.
          </p>
          <Link href="/schedule" className="link">
            غيّر الحالة من صفحة المواعيد
          </Link>
        </section>
      )}

      {confirmations.length > 0 && (
        <section aria-labelledby="messages" className="mb-20 border-t border-line pt-16">
          <h2 id="messages" className="text-21">
            رسالة التأكيد
          </h2>
          {confirmations.map(({ appointmentId, textAr }) => (
            <p key={appointmentId}>{textAr}</p>
          ))}
          <p className="text-13 text-ink-3">الرسالة للعرض هنا بس، ومبتتبعتش لحد.</p>
        </section>
      )}

      <section aria-labelledby="transcript" className="border-t border-line pt-16">
        <h2 id="transcript" className="mb-12 text-21">
          الكلام المكتوب
        </h2>
        {transcript.length === 0 ? (
          <p className="text-ink-2">
            {call.state === 'in_progress'
              ? 'المكالمة لسه شغالة. الكلام هيظهر هنا أول ما تخلص.'
              : 'مفيش كلام محفوظ للمكالمة دي.'}
          </p>
        ) : (
          <ol className="flex flex-col gap-16">
            {transcript.map((line, index) => (
              <li key={index}>
                <p className="flex justify-between gap-8 text-13 text-ink-3">
                  <span className="font-medium text-ink-2">
                    {line.speaker === 'caller' ? 'المتصل' : 'موظف الاستقبال الآلي'}
                  </span>
                  {clock(timeOf(line.at))}
                </p>
                <p dir="auto" className="[overflow-wrap:anywhere] whitespace-pre-wrap">
                  {line.text}
                </p>
              </li>
            ))}
          </ol>
        )}
      </section>
    </article>
  );
}
