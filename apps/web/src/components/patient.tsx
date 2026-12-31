'use client';

import Link from 'next/link';
import { type FormEvent, type RefObject, useEffect, useRef, useState } from 'react';
import { type Call, type Trouble, type Turn, useCall } from '@/lib/use-call';
import { callOutcome, instantLabel } from '@/lib/words';
import { AccountRow, History, useAccount } from './account';

const SERVER_COMMAND = 'uv run python -m clinic_ai.voice_server';

const turnWords: Record<Turn, string> = {
  listening: 'سامعك، اتكلم',
  thinking: 'بيشوف طلبك',
  speaking: 'بيتكلم. تقدر تقاطعه',
};

const troubleWords: Record<Trouble, string> = {
  offline: 'خدمة المكالمات مش شغالة. شغّل الأمر ده في الترمنال جوه فولدر services/ai، وسيبه مفتوح، وجرّب تاني.',
  cut: 'الاتصال اتقطع قبل ما المكالمة تخلص. ابدأ واحدة جديدة.',
  microphone_refused: 'المتصفح مانع المايك. اسمح بيه من علامة الإعدادات اللي جنب عنوان الصفحة، أو كلّمه بالكتابة.',
  no_microphone: 'مش لاقيين مايك شغال. وصّل واحد وجرّب تاني، أو كلّمه بالكتابة.',
  busy: 'في مكالمة تانية شغالة دلوقتي. استنى لما تخلص وجرّب تاني.',
  no_session: 'النسخة بتاعتك خلصت. افتح نسخة جديدة من صفحة البداية.',
  api_down: 'السيرفر بتاع العيادة مش بيرد. اتأكد إنه شغال وجرّب تاني.',
  no_hearing: 'خدمة تحويل الصوت لكلام مش بترد دلوقتي. جرّب بعد شوية، أو كلّمه بالكتابة.',
  visitor_limit_reached: 'وصلت لحد المكالمات بتاعك النهارده.',
  daily_limit_reached: 'التجربة وصلت لحد المكالمات بتاع اليوم.',
  other: 'حصل عطل والمكالمة ما بدأتش. جرّب تاني بعد شوية.',
};

function Problem({ trouble }: { trouble: NonNullable<Call['trouble']> }) {
  return (
    <div role="alert" className="mb-16 text-alarm">
      <p>
        {troubleWords[trouble.code]}
        {trouble.resetsAt && ` تقدر تجرّب تاني ${instantLabel(trouble.resetsAt)}.`}
      </p>
      {trouble.code === 'offline' && (
        <code dir="ltr" className="mt-8 block w-fit max-w-full rounded-field border border-line bg-raised px-12 py-8 font-ui text-14 text-ink [overflow-wrap:anywhere]">
          {SERVER_COMMAND}
        </code>
      )}
    </div>
  );
}

function TimeLeft({ endsAt }: { endsAt: number }) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    const show = () => setLeft(Math.max(0, Math.round((endsAt - performance.now()) / 1000)));
    show();
    const timer = setInterval(show, 1000);
    return () => clearInterval(timer);
  }, [endsAt]);
  if (left === null) return null;
  return (
    <span className="text-14 text-ink-3">
      فاضل {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
    </span>
  );
}

function WriteForm({ kind, onWrite }: { kind: Call['kind']; onWrite: (text: string) => void }) {
  const [text, setText] = useState('');
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (kind === 'chat') field.current?.focus();
  }, [kind]);
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    onWrite(text.trim());
    setText('');
  };
  return (
    <form onSubmit={send} className="border-t border-line p-16">
      <label htmlFor="message" className="mb-4 block text-14 text-ink-2">
        {kind === 'chat' ? 'رسالتك' : 'لو اسم أو رقم اتسمع غلط، اكتبه هنا'}
      </label>
      <div className="flex gap-8">
        <input
          id="message"
          ref={field}
          className="field"
          dir="auto"
          autoComplete="off"
          maxLength={500}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <button className={`button ${kind === 'chat' ? 'button-main' : 'button-plain'}`}>ابعت</button>
      </div>
    </form>
  );
}

function MicrophoneRow({ call, level, onChoose }: { call: Call; level: RefObject<HTMLSpanElement | null>; onChoose: (id: string) => void }) {
  return (
    <div className="border-b border-line px-16 py-12">
      <div className="flex flex-wrap items-center gap-x-12 gap-y-8">
        <label htmlFor="microphone" className="text-14 text-ink-2">
          المايك
        </label>
        <select
          id="microphone"
          className="h-touch min-w-0 flex-1 rounded-field border border-ink-3 bg-sheet px-8 text-14"
          value={call.microphone}
          onChange={(event) => onChoose(event.target.value)}
          aria-describedby={call.microphoneTrouble ? 'microphone-trouble' : undefined}
        >
          {!call.microphone && <option value="">المايك الأساسي للجهاز</option>}
          {call.microphones.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <span className="block h-8 w-48 overflow-clip rounded-mark bg-line" aria-hidden>
          <span ref={level} className="block h-full origin-right scale-x-0 bg-ink-2" />
        </span>
      </div>
      {call.microphoneTrouble && (
        <p id="microphone-trouble" role="alert" className="mt-8 text-14 text-alarm">
          {call.microphoneTrouble === 'quiet'
            ? 'لو بتتكلم دلوقتي، فصوتك مش واصل من المايك ده. اختار مايك تاني من القايمة.'
            : 'المايك ده ما اشتغلش. اختار واحد تاني.'}
        </p>
      )}
    </div>
  );
}

function Lines({ call }: { call: Call }) {
  const list = useRef<HTMLOListElement>(null);
  // Only the list moves, never the page.
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [call.lines.length, call.turn]);
  return (
    <ol ref={list} aria-live="polite" aria-label="الكلام" className="max-h-talk min-h-talk-least overflow-y-auto">
      {call.lines.map((line) => (
        <li key={line.id} className={`px-16 py-12 ${line.by === 'patient' ? 'bg-raised' : ''}`}>
          <p className="text-13 font-medium text-ink-2">
            {line.by === 'patient' ? 'إنت' : 'موظف الاستقبال الآلي'}
            {line.silent && <span className="font-normal text-alarm"> الجملة دي ما اتقالتش بالصوت</span>}
          </p>
          <p dir="auto" className="[overflow-wrap:anywhere] whitespace-pre-wrap">
            {line.text}
          </p>
        </li>
      ))}
      {call.kind === 'chat' && call.phase === 'live' && call.turn === 'thinking' && (
        <li className="px-16 py-12 text-ink-3">بيكتب</li>
      )}
    </ol>
  );
}

function Outcome({ ended }: { ended: NonNullable<Call['ended']> }) {
  const onSchedule = ended.result === 'booked' || ended.result === 'rescheduled' || ended.result === 'cancelled';
  return (
    <div role="status" className="mb-16">
      <p>المكالمة خلصت. النتيجة: {callOutcome({ state: 'ended', result: ended.result })}.</p>
      <p className="flex flex-wrap gap-x-24">
        {onSchedule && (
          <Link href="/schedule" className="link">
            افتح جدول المواعيد
          </Link>
        )}
        <Link href={`/calls/${ended.callId}`} className="link">
          افتح سجل المكالمة
        </Link>
      </p>
    </div>
  );
}

export function PatientPage() {
  const level = useRef<HTMLSpanElement>(null);
  const { call, start, write, hangUp, chooseMicrophone } = useCall(level);
  const { phase, kind } = call;
  const going = phase === 'opening' || phase === 'live' || phase === 'closing';
  const again = phase === 'over';
  const { account, isKnown, become } = useAccount();
  return (
    <div className="max-w-text">
      <h1 className="mb-4 text-30">كلّم العيادة كأنك مريض</h1>
      <p className="mb-20 text-ink-2">
        اطلب ميعاد، أو انقله، أو الغيه، أو اسأل عن الأسعار والمواعيد. اللي يتحجز هنا بيظهر في الجدول على طول.
      </p>

      {isKnown && <AccountRow account={account} become={become} locked={going} />}

      {again && call.trouble && <Problem trouble={call.trouble} />}
      {again && call.ended && <Outcome ended={call.ended} />}

      {!going && (
        <>
          <div className="flex flex-wrap gap-12">
            <button type="button" className="button button-main" onClick={() => void start('voice')}>
              اتصل بالصوت
            </button>
            <button type="button" className="button button-plain" onClick={() => void start('chat')}>
              اكتب رسالة
            </button>
          </div>
          <p className="mt-12 text-14 text-ink-3">
            قول أسماء وأرقام من خيالك، لأن صوتك وكلامك بيروحوا لجوجل، وممكن تستخدمهم في تحسين خدماتها ويسمعهم حد
            هناك. إحنا مش بنسجل الصوت، والكلام المكتوب بيتمسح مع نسختك.
          </p>
        </>
      )}

      {(going || call.lines.length > 0) && (
        <section aria-label={kind === 'voice' ? 'المكالمة' : 'المحادثة'} className={`box overflow-clip ${going ? '' : 'mt-24'}`}>
          {going && (
            <div className="flex min-h-line flex-wrap items-center gap-x-16 border-b border-line px-16 py-8">
              <p role="status" className="font-medium">
                {phase === 'opening' && 'بنوصّلك بالعيادة'}
                {phase === 'closing' && 'بنقفل ونحفظ'}
                {phase === 'live' && (kind === 'voice' ? turnWords[call.turn] : 'المحادثة مفتوحة')}
              </p>
              {phase === 'live' && <TimeLeft endsAt={call.endsAt} />}
              <button
                type="button"
                className="button button-alarm ms-auto"
                disabled={phase !== 'live'}
                onClick={hangUp}
              >
                {kind === 'voice' ? 'اقفل المكالمة' : 'اقفل المحادثة'}
              </button>
            </div>
          )}
          {phase === 'live' && kind === 'voice' && (
            <MicrophoneRow call={call} level={level} onChoose={(id) => void chooseMicrophone(id)} />
          )}
          <Lines call={call} />
          {phase === 'live' && <WriteForm kind={kind} onWrite={write} />}
        </section>
      )}

      {account && <History account={account} />}
    </div>
  );
}
