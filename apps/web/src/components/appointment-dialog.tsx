'use client';

import { X } from 'lucide-react';
import { type FormEvent, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/api/client';
import type { Appointment, AppointmentChange, Doctor, Slot } from '@/api/types';
import { addDays, BOOKING_DAYS, dateOf, isDate, timeOf, toMinutes } from '@/lib/time';
import { clock, dayLabel, errorWords, instantLabel, unavailableWords, unsureWords } from '@/lib/words';
import { useDashboard, useData } from './dashboard';
import { FormField, focusFirstError } from './form-field';
import { DateField } from './typed-field';

/** What the form was opened for. */
export type Paper =
  | { kind: 'new'; doctorId: string | undefined; date: string; minute?: number }
  | { kind: 'change'; appointment: Appointment };

type FieldName = 'date' | 'time' | 'name' | 'phone' | 'form';
type Errors = Partial<Record<FieldName, string>>;
const NO_TIME = 'اختار وقت من الأوقات الفاضية.';

const FIELD_OF_PATH: Record<string, FieldName> = {
  startsAt: 'time',
  doctorId: 'time',
  patientName: 'name',
  patientPhone: 'phone',
};

function errorsOf(error: ApiError): Errors {
  if (error.code === 'network') return { form: unsureWords.appointment };
  if (error.code === 'invalid_phone') return { phone: errorWords(error) };
  if (error.code === 'slot_unavailable') return { time: errorWords(error) };
  const fields = error.details.fields?.flatMap(({ path }) => FIELD_OF_PATH[path] ?? []) ?? [];
  if (fields.length > 0) return Object.fromEntries(fields.map((field) => [field, 'راجع المكتوب هنا.']));
  return { form: errorWords(error) };
}

export function AppointmentDialog({
  paper,
  doctors,
  onClose,
}: {
  paper: Paper;
  doctors: Doctor[];
  onClose: () => void;
}) {
  const { now, nowMs, refresh } = useDashboard();
  const old = paper.kind === 'change' ? paper.appointment : null;
  const started = !!old && Date.parse(old.startsAt) <= nowMs;

  const dialog = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const id = useId();
  // Closed before it leaves the page, so that the browser puts the focus back where it was.
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  // The doctor of an old appointment stays in the list even when they take no new ones.
  const choices = doctors.filter((doctor) => doctor.active || doctor.id === old?.doctorId);
  const [doctorId, setDoctorId] = useState(
    old?.doctorId ?? (paper.kind === 'new' ? paper.doctorId : undefined) ?? choices[0]?.id ?? '',
  );
  const [date, setDate] = useState(old ? dateOf(old.startsAt) : paper.kind === 'new' ? paper.date : now.date);
  /** The clock time that is wanted, in minutes. It counts only where the chosen doctor and day have it. */
  const [minute, setMinute] = useState(
    old ? toMinutes(timeOf(old.startsAt)) : paper.kind === 'new' ? paper.minute : undefined,
  );
  const [name, setName] = useState(old?.patientName ?? '');
  const [phone, setPhone] = useState(old?.patientPhone ?? '');
  const [errors, setErrors] = useState<Errors>({});
  /** Goes up each time something was refused, to move to the first field with an error */
  const [refusals, setRefusals] = useState(0);
  useEffect(() => {
    if (refusals > 0) focusFirstError(form.current);
  }, [refusals]);
  /** Save was pressed before the free times arrived */
  const [tooEarly, setTooEarly] = useState(false);
  const [others, setOthers] = useState<Slot[]>([]);
  const [saving, setSaving] = useState(false);
  const [askCancel, setAskCancel] = useState(false);
  const [cancelWasAsked, setCancelWasAsked] = useState(false);

  const free = useData(`free ${doctorId} ${date} ${old?.id ?? ''}`, async (signal) =>
    started || !doctorId || !isDate(date)
      ? null
      : api.freeTimes({ doctorId, date, ignoreAppointmentId: old?.id }, signal),
  );
  const slots = free.data?.slots ?? [];
  // Hours can change after booking, so the present time is not always one of the free ones. It counts
  // only while the doctor and the day are still the present ones.
  const isOldTime =
    !!old && doctorId === old.doctorId && date === dateOf(old.startsAt) && minute === toMinutes(timeOf(old.startsAt));
  const chosen = isOldTime
    ? old.startsAt
    : (slots.find((slot) => toMinutes(timeOf(slot.startsAt)) === minute)?.startsAt ?? '');
  const oldIsMissing = isOldTime && !slots.some((slot) => slot.startsAt === chosen);
  const waiting = !chosen && free.data === undefined && free.error?.code !== 'not_found';
  // The wanted time can become free after the press.
  const timeError = chosen && errors.time === NO_TIME ? undefined : errors.time;

  const pickDay = (change: { doctorId?: string; date?: string }) => {
    if (change.doctorId) setDoctorId(change.doctorId);
    if (change.date !== undefined) setDate(change.date);
    setErrors((all) => ({ ...all, date: undefined, time: undefined }));
    setTooEarly(false);
    setOthers([]);
  };

  const run = async (work: () => Promise<unknown>) => {
    setSaving(true);
    try {
      await work();
      refresh();
      onClose();
    } catch (reason) {
      const error = reason instanceof ApiError ? reason : new ApiError('network');
      setErrors(errorsOf(error));
      setOthers(error.details.alternatives ?? []);
      setAskCancel(false);
      setSaving(false);
      // Somebody else changed this day, or this change was saved after all, so ask for it again.
      if (error.code === 'slot_unavailable' || error.code === 'network') refresh();
      setRefusals((n) => n + 1);
    }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const missing: Errors = {
      ...(isDate(date) ? {} : { date: 'اكتب اليوم زي 30/12/2026.' }),
      ...(chosen || waiting || !isDate(date) ? {} : { time: NO_TIME }),
      ...(name.trim().length >= 2 ? {} : { name: 'اكتب اسم المريض، حرفين على الأقل.' }),
      ...(phone.trim() ? {} : { phone: 'اكتب رقم موبايل المريض.' }),
    };
    setErrors(missing);
    setTooEarly(waiting);
    if (Object.keys(missing).length > 0) return setRefusals((n) => n + 1);
    if (waiting) return;

    if (!old) {
      return void run(() =>
        api.addAppointment({ doctorId, startsAt: chosen, patientName: name.trim(), patientPhone: phone }),
      );
    }
    const change: AppointmentChange = {
      ...(doctorId === old.doctorId ? {} : { doctorId }),
      ...(chosen === old.startsAt ? {} : { startsAt: chosen }),
      ...(name.trim() === old.patientName ? {} : { patientName: name.trim() }),
      ...(phone === old.patientPhone ? {} : { patientPhone: phone }),
    };
    if (Object.keys(change).length === 0) return onClose();
    void run(() => api.changeAppointment(old.id, change));
  };

  const timeHint = (() => {
    if (started) return 'الميعاد بدأ خلاص، فتقدر تصلّح الاسم والرقم بس.';
    if (free.error?.code === 'not_found') return 'الدكتور ده مبقاش بياخد حجوزات. اختار دكتور تاني.';
    if (free.error) return 'مش عارفين نجيب الأوقات الفاضية. بنحاول تاني.';
    if (chosen || !free.data) return undefined;
    if (!free.data.reason) {
      return minute === undefined || timeError
        ? undefined
        : `الساعة ${clock(minute)} مش فاضية في اليوم ده. اختار وقت تاني.`;
    }
    if (free.data.reason === 'taken') return 'اليوم ده كله محجوز. جرّب يوم تاني.';
    return `${unavailableWords[free.data.reason]} جرّب يوم تاني.`;
  })();

  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onClose();
      }}
      className="m-auto max-h-[calc(100dvh-32px)] w-[calc(100%-32px)] max-w-form overflow-y-auto rounded-box border border-line bg-sheet p-20 text-ink shadow-float backdrop:bg-ink/40"
    >
      <div className="mb-16 flex items-start justify-between gap-12">
        <div>
          <h2 id={`${id}-title`} className="text-21">
            {old ? 'تعديل ميعاد' : 'ميعاد جديد'}
          </h2>
          {old && <p className="text-14 text-ink-2">{instantLabel(old.startsAt)}</p>}
        </div>
        <button
          type="button"
          aria-label="اقفل من غير حفظ"
          className="grid size-touch shrink-0 place-items-center rounded-field text-ink-2 hover:bg-raised"
          onClick={onClose}
          disabled={saving}
        >
          <X aria-hidden className="size-icon" strokeWidth={1.5} />
        </button>
      </div>

      {askCancel && old ? (
        <div>
          <p className="mb-20 font-medium">
            إلغاء ميعاد {old.patientName}، {clock(timeOf(old.startsAt))}؟
          </p>
          <div className="flex flex-wrap gap-12">
            <button
              type="button"
              className="button button-main"
              disabled={saving}
              onClick={() => void run(() => api.cancelAppointment(old.id))}
            >
              الغي الميعاد
            </button>
            <button
              type="button"
              autoFocus
              className="button button-plain"
              disabled={saving}
              onClick={() => setAskCancel(false)}
            >
              سيبه زي ما هو
            </button>
          </div>
        </div>
      ) : (
        <form ref={form} noValidate onSubmit={save} className="flex flex-col gap-16">
          <FormField id={`${id}-doctor`} label="الدكتور">
            {(field) => (
              <select
                {...field}
                className="field"
                value={doctorId}
                disabled={started}
                onChange={(event) => pickDay({ doctorId: event.target.value })}
              >
                {choices.map((doctor) => (
                  <option key={doctor.id} value={doctor.id}>
                    {doctor.nameAr}
                  </option>
                ))}
              </select>
            )}
          </FormField>
          <div className="grid gap-16 tablet:grid-cols-2">
            <FormField id={`${id}-date`} label="اليوم" error={errors.date} hint={isDate(date) ? dayLabel(date) : undefined}>
              {(field) => (
                <DateField
                  {...field}
                  value={date}
                  min={now.date}
                  max={addDays(now.date, BOOKING_DAYS)}
                  disabled={started}
                  onChange={(next) => pickDay({ date: next })}
                />
              )}
            </FormField>
            <FormField id={`${id}-time`} label="الساعة" error={timeError} hint={timeHint}>
              {(field) => (
                <select
                  {...field}
                  className="field"
                  value={chosen}
                  disabled={started}
                  onChange={(event) => {
                    setMinute(toMinutes(timeOf(event.target.value)));
                    setErrors((all) => ({ ...all, time: undefined }));
                    setOthers([]);
                  }}
                >
                  <option value="" disabled>
                    {free.data === undefined && !free.error ? 'بنشوف الفاضي' : 'اختار وقت'}
                  </option>
                  {oldIsMissing && <option value={chosen}>{clock(timeOf(chosen))}</option>}
                  {slots.map((slot) => (
                    <option key={slot.startsAt} value={slot.startsAt}>
                      {clock(timeOf(slot.startsAt))}
                    </option>
                  ))}
                </select>
              )}
            </FormField>
          </div>
          {others.length > 0 && (
            <div role="group" aria-label="أقرب أوقات فاضية" className="flex flex-wrap items-center gap-8 text-14">
              <span className="text-ink-2">أقرب أوقات فاضية:</span>
              {others.map((slot) => (
                <button
                  key={slot.startsAt}
                  type="button"
                  className="button button-plain"
                  onClick={() => {
                    pickDay({ doctorId: slot.doctorId, date: dateOf(slot.startsAt) });
                    setMinute(toMinutes(timeOf(slot.startsAt)));
                  }}
                >
                  {instantLabel(slot.startsAt)}
                </button>
              ))}
            </div>
          )}
          <FormField id={`${id}-name`} label="اسم المريض" error={errors.name}>
            {(field) => (
              <input
                {...field}
                className="field"
                autoComplete="off"
                maxLength={80}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </FormField>
          <FormField
            id={`${id}-phone`}
            label="رقم الموبايل"
            error={errors.phone}
            hint={old ? undefined : 'اكتب اسم ورقم من خيالك، دي نسخة تجريبية.'}
          >
            {(field) => (
              <input
                {...field}
                type="tel"
                dir="ltr"
                className="field text-end"
                autoComplete="off"
                maxLength={30}
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
              />
            )}
          </FormField>
          {errors.form && (
            <p role="alert" className="text-14 text-alarm">
              {errors.form}
            </p>
          )}
          <div>
            {/* Always in the page, so that a screen reader reads the words when they appear. */}
            <p role="status" className="text-14 text-ink-2 not-empty:mb-12">
              {tooEarly && waiting && 'لسه الأوقات الفاضية ما ظهرتش. احفظ تاني لما تظهر.'}
            </p>
            <div className="flex flex-wrap justify-between gap-12">
              <button type="submit" className="button button-main" disabled={saving}>
                {saving ? 'بنحفظ' : old ? 'احفظ التعديل' : 'احجز الميعاد'}
              </button>
              {old && !started && (
                <button
                  type="button"
                  // After "leave it", the person is back where they were.
                  autoFocus={cancelWasAsked}
                  className="button button-alarm"
                  onClick={() => {
                    setAskCancel(true);
                    setCancelWasAsked(true);
                  }}
                >
                  إلغاء الميعاد
                </button>
              )}
            </div>
          </div>
        </form>
      )}
    </dialog>
  );
}
