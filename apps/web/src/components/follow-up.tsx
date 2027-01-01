'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/api/client';
import type { Callback, Task, TaskOutcome } from '@/api/types';
import { addDays, dateOf, isDate } from '@/lib/time';
import { dayLabel, dueWords, errorWords, instantLabel, outcomeWords, unsureWords } from '@/lib/words';
import { CallbackRow } from './callbacks';
import { useDashboard } from './dashboard';
import { FormField, focusFirstError } from './form-field';
import { Sheet } from './sheet';
import { DateField } from './typed-field';

export const wordsOf = (task: Task) => (task.missedAt ? `ماجاش ميعاد ${instantLabel(task.missedAt)}` : (task.text ?? ''));

/** Saves from a sheet and closes it, or says what went wrong and moves to the first wrong field. */
function useSave<Errors extends { form?: string }>(onClose: () => void) {
  const { refresh } = useDashboard();
  const form = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Errors>({} as Errors);
  const [saving, setSaving] = useState(false);
  useEffect(() => focusFirstError(form.current), [errors]);
  const save = async (work: () => Promise<unknown>) => {
    setSaving(true);
    setErrors({} as Errors);
    try {
      await work();
      refresh();
      onClose();
    } catch (reason) {
      const error = reason instanceof ApiError ? reason : new ApiError('network');
      setErrors({ form: error.code === 'network' ? unsureWords.task : errorWords(error) } as Errors);
      setSaving(false);
      // It may have been saved after all, or somebody else closed it.
      refresh();
    }
  };
  return { form, errors, setErrors, saving, save };
}

export function CloseTask({ task, onClose }: { task: Task; onClose: () => void }) {
  const { now } = useDashboard();
  const [outcome, setOutcome] = useState<TaskOutcome>();
  const [note, setNote] = useState('');
  const { form, errors, setErrors, saving, save } = useSave<{ outcome?: string; form?: string }>(onClose);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (!outcome) return setErrors({ outcome: 'اختار حصل إيه.' });
    void save(() => api.closeTask(task.id, { outcome, note: note.trim() || null }));
  };
  return (
    <Sheet title="قفل المهمة" under={wordsOf(task)} busy={saving} onClose={onClose}>
      <form ref={form} noValidate onSubmit={submit} className="flex flex-col gap-16">
        <fieldset role="radiogroup" aria-invalid={errors.outcome ? true : undefined} aria-describedby={errors.outcome && 'outcome-error'}>
          <legend className="mb-4 text-14 text-ink-2">حصل إيه؟</legend>
          <div className="grid grid-cols-2 gap-x-16">
            {Object.entries(outcomeWords).map(([value, word], index) => (
              <label key={value} className="flex min-h-touch cursor-pointer items-center gap-8">
                <input
                  type="radio"
                  name="outcome"
                  data-first={index === 0 || undefined}
                  className="size-icon accent-ink"
                  checked={outcome === value}
                  onChange={() => {
                    setOutcome(value as TaskOutcome);
                    setErrors({});
                  }}
                />
                {word}
              </label>
            ))}
          </div>
          {errors.outcome && (
            <p id="outcome-error" className="mt-4 text-13 text-alarm">
              {errors.outcome}
            </p>
          )}
        </fieldset>
        {outcome === 'no_answer' && task.dueOn <= now.date && (
          <div className="flex flex-wrap items-center justify-between gap-x-16 gap-y-8">
            <p className="text-14 text-ink-2">هتجربوا تاني؟ سيبها مفتوحة.</p>
            <button
              type="button"
              className="button button-plain"
              disabled={saving}
              onClick={() => void save(() => api.moveTask(task.id, addDays(now.date, 1)))}
            >
              انقلها لبكرة
            </button>
          </div>
        )}
        <FormField id="task-note" label="ملاحظة، لو محتاج" hint="متكتبش أي معلومة طبية هنا.">
          {(field) => (
            <textarea
              {...field}
              rows={2}
              className="field h-auto resize-y py-8"
              maxLength={500}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
        </FormField>
        {errors.form && (
          <p role="alert" className="text-14 text-alarm">
            {errors.form}
          </p>
        )}
        <button className="button button-main self-start" disabled={saving}>
          {saving ? 'بنحفظ' : 'اقفل المهمة'}
        </button>
      </form>
    </Sheet>
  );
}

function AddTask({ patientId, onClose }: { patientId: string; onClose: () => void }) {
  const { now } = useDashboard();
  const [text, setText] = useState('');
  const [date, setDate] = useState(now.date);
  const { form, errors, setErrors, saving, save } = useSave<{ text?: string; date?: string; form?: string }>(onClose);
  const last = addDays(now.date, 365);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const wrong = {
      ...(text.trim() ? {} : { text: 'اكتب المطلوب يتعمل.' }),
      ...(isDate(date) && date >= now.date && date <= last ? {} : { date: 'اكتب يوم من النهارده لحد سنة قدام.' }),
    };
    if (Object.keys(wrong).length > 0) return setErrors(wrong);
    void save(() => api.addTask(patientId, { text: text.trim(), dueOn: date }));
  };
  return (
    <Sheet title="مهمة جديدة" busy={saving} onClose={onClose}>
      <form ref={form} noValidate onSubmit={submit} className="flex flex-col gap-16">
        <FormField id="task-text" label="المهمة" error={errors.text} hint="للمواعيد والتواصل بس. متكتبش أي معلومة طبية هنا.">
          {(field) => (
            <input
              {...field}
              data-first
              className="field"
              autoComplete="off"
              maxLength={200}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          )}
        </FormField>
        <FormField id="task-date" label="اليوم" error={errors.date} hint={isDate(date) ? dayLabel(date) : undefined}>
          {(field) => <DateField {...field} value={date} min={now.date} max={last} onChange={setDate} />}
        </FormField>
        {errors.form && (
          <p role="alert" className="text-14 text-alarm">
            {errors.form}
          </p>
        )}
        <button className="button button-main self-start" disabled={saving}>
          {saving ? 'بنحفظ' : 'ضيف المهمة'}
        </button>
      </form>
    </Sheet>
  );
}

function TaskRow({ task, onEnd }: { task: Task; onEnd: () => void }) {
  const { now } = useDashboard();
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-16 gap-y-8 border-line-soft p-16 not-first:border-t">
      <div className="min-w-0 flex-1 basis-1/2">
        <p dir="auto" className="text-start font-medium [overflow-wrap:anywhere]">
          {wordsOf(task)}
        </p>
        <p className={`text-14 ${task.dueOn < now.date ? 'font-medium' : 'text-ink-2'}`}>{dueWords(task.dueOn, now.date)}</p>
      </div>
      <button type="button" className="button button-plain" onClick={onEnd}>
        اقفل المهمة
      </button>
    </li>
  );
}

export function ClosedTask({ task }: { task: Task }) {
  return (
    <li className="border-t border-line-soft px-16 py-12 text-14">
      <p dir="auto" className="text-start [overflow-wrap:anywhere]">
        {wordsOf(task)}
      </p>
      <p className="text-ink-2 [overflow-wrap:anywhere]">
        {task.outcome && outcomeWords[task.outcome]}
        {task.note && <span dir="auto">: {task.note}</span>}
      </p>
      <p className="text-13 text-ink-3">{task.doneAt && dayLabel(dateOf(task.doneAt))}</p>
    </li>
  );
}

/** Everything that the staff still have to do for one patient, and what they did. */
export function FollowUp({ patientId, callbacks, tasks }: { patientId: string; callbacks: Callback[]; tasks: Task[] }) {
  const [sheet, setSheet] = useState<Task | 'new' | null>(null);
  const open = tasks.filter(({ status }) => status === 'open');
  const done = tasks.filter(({ status }) => status === 'done');
  const nothing = callbacks.length + open.length === 0;
  return (
    <>
      <div className="box">
        {nothing ? (
          <p className="p-16 text-ink-2">مفيش متابعة مطلوبة للمريض ده.</p>
        ) : (
          <ul>
            {callbacks.map((callback) => (
              <CallbackRow key={callback.id} callback={callback} />
            ))}
            {open.map((task) => (
              <TaskRow key={task.id} task={task} onEnd={() => setSheet(task)} />
            ))}
          </ul>
        )}
        {done.length > 0 && (
          <details className="border-t border-line-soft">
            <summary className="min-h-touch px-16 py-12 text-14 text-ink-2">مهام اتقفلت ({done.length})</summary>
            <ul>
              {done.map((task) => (
                <ClosedTask key={task.id} task={task} />
              ))}
            </ul>
          </details>
        )}
      </div>
      <button type="button" className="button button-plain mt-12" onClick={() => setSheet('new')}>
        مهمة جديدة
      </button>
      {sheet === 'new' && <AddTask patientId={patientId} onClose={() => setSheet(null)} />}
      {sheet && sheet !== 'new' && <CloseTask task={sheet} onClose={() => setSheet(null)} />}
    </>
  );
}
