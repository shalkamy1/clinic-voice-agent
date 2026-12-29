'use client';

import { Trash2 } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { api, ApiError } from '@/api/client';
import type { Clinic, Doctor, Settings, WeekdayRange } from '@/api/types';
import { hoursProblems } from '@/lib/hours';
import { isDate } from '@/lib/time';
import { isPrice, MOST_EGP, readPrice, typedText } from '@/lib/typed';
import { useDraft } from '@/lib/use-draft';
import { errorWords, unsureWords, WEEK, WEEKDAYS } from '@/lib/words';
import { useDashboard, useData } from './dashboard';
import { FormField, focusFirstError } from './form-field';
import { DateField, TimeField } from './typed-field';

type FieldErrors = Record<string, string>;
type Specialties = Settings['specialties'];

/**
 * Saves one form, and keeps the errors and the "saved" note next to it. `problems` is what is wrong
 * with the draft now. It shows after the first press on save, so an error leaves as soon as it is
 * corrected and always sits on its own row. What the API refused belongs to the draft it was sent.
 */
function useSave(draft: unknown, dirty: boolean, problems: FieldErrors) {
  const { refresh } = useDashboard();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [tried, setTried] = useState(false);
  const [refused, setRefused] = useState<{ draft: unknown; errors: FieldErrors } | null>(null);
  /** Goes up each time a save failed, to move to the first field with an error */
  const [failures, setFailures] = useState(0);
  const errors: FieldErrors = dirty
    ? { ...(tried ? problems : {}), ...(refused && refused.draft === draft ? refused.errors : {}) }
    : {};

  const clear = () => {
    setTried(false);
    setRefused(null);
  };
  const save = async (work: () => Promise<unknown>) => {
    setSaved(false);
    setRefused(null);
    if (Object.keys(problems).length > 0) {
      setTried(true);
      return setFailures((n) => n + 1);
    }
    setSaving(true);
    try {
      await work();
      refresh();
      setSaved(true);
      clear();
    } catch (reason) {
      const error = reason instanceof ApiError ? reason : new ApiError('network');
      const fields = Object.fromEntries((error.details.fields ?? []).map(({ path }) => [path, 'راجع المكتوب هنا.']));
      if (error.code === 'invalid_phone') fields.phone = errorWords(error);
      else if (error.code === 'doctor_has_appointments') fields.active = errorWords(error);
      else fields.form = error.code === 'network' ? unsureWords.settings : errorWords(error);
      setRefused({ draft, errors: fields });
      setFailures((n) => n + 1);
      // It may have been saved after all, and then the form follows what is saved.
      if (error.code === 'network') refresh();
    } finally {
      setSaving(false);
    }
  };
  return { saving, saved, errors, failures, save, clear };
}

function EditForm({
  state,
  dirty,
  onSave,
  onReset,
  saveWord = 'احفظ التعديل',
  children,
}: {
  state: ReturnType<typeof useSave>;
  dirty: boolean;
  onSave: () => void;
  onReset: () => void;
  saveWord?: string;
  children: ReactNode;
}) {
  const { session } = useDashboard();
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.failures > 0) focusFirstError(form.current);
  }, [state.failures]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (dirty && !state.saving) onSave();
  };
  return (
    <form ref={form} noValidate onSubmit={submit}>
      <fieldset disabled={session.role !== 'manager' || state.saving} className="flex min-w-0 flex-col gap-16">
        {children}
        {state.errors.form && (
          <p role="alert" className="text-14 text-alarm">
            {state.errors.form}
          </p>
        )}
        {dirty && (
          <div className="flex flex-wrap items-center gap-12">
            <button type="submit" className="button button-main">
              {state.saving ? 'بنحفظ' : saveWord}
            </button>
            <button type="button" className="button button-plain"
              onClick={() => {
                state.clear();
                onReset();
              }}
            >
              سيب التعديل
            </button>
          </div>
        )}
      </fieldset>
      <p role="status" className="mt-8 text-14 text-ok empty:hidden">
        {state.saved && !dirty ? 'اتحفظ.' : null}
      </p>
    </form>
  );
}

const required = (values: Record<string, string>, least = 1): FieldErrors =>
  Object.fromEntries(
    Object.entries(values)
      .filter(([, value]) => value.trim().length < least)
      .map(([path]) => [path, least > 1 ? 'اكتب حرفين على الأقل.' : 'اكتب حاجة هنا.']),
  );

function ClinicForm({ saved }: { saved: Clinic }) {
  const id = useId();
  const { draft, dirty, setDraft, reset, settle } = useDraft(saved);
  const state = useSave(draft, dirty, required({ ...draft }));
  const fields: { key: keyof Clinic; label: string; dir?: 'ltr'; end?: boolean }[] = [
    { key: 'nameAr', label: 'اسم العيادة بالعربي' },
    { key: 'nameEn', label: 'اسم العيادة بالإنجليزي', dir: 'ltr' },
    { key: 'addressAr', label: 'العنوان بالعربي' },
    { key: 'addressEn', label: 'العنوان بالإنجليزي', dir: 'ltr' },
    { key: 'phone', label: 'الموبايل', dir: 'ltr', end: true },
  ];
  return (
    <div className="box p-16 tablet:p-24">
      <EditForm
        state={state}
        dirty={dirty}
        onReset={reset}
        onSave={() => void state.save(() => api.setClinic(draft).then(settle))}
      >
        <div className="grid gap-16 tablet:grid-cols-2">
          {fields.map(({ key, label, dir, end }) => (
            <FormField key={key} id={`${id}-${key}`} label={label} error={state.errors[key]}>
              {(field) => (
                <input
                  {...field}
                  className={`field ${end ? 'text-end' : ''}`}
                  dir={dir}
                  type={key === 'phone' ? 'tel' : 'text'}
                  maxLength={key === 'phone' ? 30 : 120}
                  value={draft[key]}
                  onChange={(event) => setDraft((old) => ({ ...old, [key]: event.target.value }))}
                />
              )}
            </FormField>
          ))}
        </div>
      </EditForm>
    </div>
  );
}

interface Column<Row> {
  key: keyof Row & string;
  label: string;
  type?: 'date' | 'price';
  dir?: 'ltr';
}

/** Holidays, prices and insurers: a list where rows are changed, added and removed, then saved together. */
function ListForm<Row extends object>({
  listKey,
  saved,
  columns,
  blank,
  words,
  most,
  onSave,
  check,
}: {
  /** The name of the list in the API, which starts the path of its errors */
  listKey: string;
  saved: Row[];
  columns: Column<Row>[];
  blank: Row;
  words: { empty: string; add: string };
  /** The API takes no more rows than this */
  most: number;
  onSave: (rows: Row[]) => Promise<unknown>;
  check?: (rows: Row[]) => FieldErrors;
}) {
  const id = useId();
  const { draft, dirty, setDraft, reset, settle } = useDraft(saved);
  const state = useSave(draft, dirty, {
    ...required(
      Object.fromEntries(
        draft.flatMap((row, index) =>
          columns.map(({ key }) => [`${listKey}.${index}.${key}`, String(row[key] ?? '')]),
        ),
      ),
    ),
    ...check?.(draft),
  });
  const change = (index: number, key: string, value: unknown) =>
    setDraft((rows) => rows.map((old, i) => (i === index ? { ...old, [key]: value } : old)));
  return (
    <div className="box p-16 tablet:p-24">
      <EditForm
        state={state}
        dirty={dirty}
        onReset={reset}
        onSave={() => void state.save(() => onSave(draft).then(settle))}
      >
        {draft.length === 0 && <p className="text-ink-2">{words.empty}</p>}
        <ul>
          {draft.map((row, index) => (
            <li
              key={index}
              className="flex items-start gap-8 border-line-soft py-16 not-first:border-t first:pt-0"
            >
              <div className="grid min-w-0 flex-1 gap-12 tablet:grid-flow-col tablet:auto-cols-fr">
                {columns.map(({ key, label, type, dir }) => (
                  <FormField
                    key={key}
                    id={`${id}-${index}-${key}`}
                    label={label}
                    error={state.errors[`${listKey}.${index}.${key}`]}
                  >
                    {(field) =>
                      type === 'date' ? (
                        <DateField
                          {...field}
                          value={String(row[key] ?? '')}
                          onChange={(value) => change(index, key, value)}
                        />
                      ) : (
                        <input
                          {...field}
                          className={`field ${type === 'price' ? 'text-end' : ''}`}
                          dir={type === 'price' ? 'ltr' : dir}
                          inputMode={type === 'price' ? 'numeric' : undefined}
                          maxLength={type === 'price' ? 12 : 120}
                          value={String(row[key] ?? '')}
                          onChange={({ target }) =>
                            change(index, key, type === 'price' ? readPrice(typedText(target)) : target.value)
                          }
                        />
                      )
                    }
                  </FormField>
                ))}
              </div>
              <button
                type="button"
                aria-label={`امسح السطر رقم ${index + 1}`}
                className="mt-24 grid size-touch shrink-0 place-items-center rounded-field text-ink-2 hover:bg-raised"
                onClick={() => setDraft((rows) => rows.filter((_, i) => i !== index))}
              >
                <Trash2 aria-hidden className="size-icon" strokeWidth={1.5} />
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="button button-plain self-start"
          disabled={draft.length >= most}
          onClick={() => setDraft((rows) => [...rows, blank])}
        >
          {words.add}
        </button>
      </EditForm>
    </div>
  );
}

/** The API takes 28 ranges for the week. */
const RANGES_A_DAY = 4;

function HoursEditor({
  hours,
  problems,
  onChange,
}: {
  hours: WeekdayRange[];
  problems: FieldErrors;
  onChange: (change: (hours: WeekdayRange[]) => WeekdayRange[]) => void;
}) {
  const edit = (index: number, change: Partial<WeekdayRange>) =>
    onChange((all) => all.map((range, i) => (i === index ? { ...range, ...change } : range)));
  return (
    <fieldset className="min-w-0">
      <legend className="mb-8 font-medium">مواعيد الشغل</legend>
      <ul>
        {WEEK.map((weekday) => {
          const problem = problems[`day${weekday}`];
          const ranges = hours.flatMap((range, index) => (range.weekday === weekday ? [{ range, index }] : []));
          return (
            <li
              key={weekday}
              className="grid gap-x-16 gap-y-4 border-t border-line-soft py-8 tablet:grid-cols-[var(--spacing-times)_1fr_auto]"
            >
              <span className="flex min-h-touch items-center">{WEEKDAYS[weekday]}</span>
              <div className="flex min-w-0 flex-col gap-8">
                {ranges.length === 0 && <span className="flex min-h-touch items-center text-ink-3">إجازة</span>}
                {ranges.map(({ range, index }, order) => (
                  <span key={order} className="flex items-center gap-8">
                    {(['start', 'end'] as const).map((side) => (
                      <TimeField
                        key={side}
                        placeholder={side === 'start' ? 'من' : 'لحد'}
                        aria-label={`${WEEKDAYS[weekday]}، الفترة ${order + 1}، ${side === 'start' ? 'من' : 'لحد'}`}
                        aria-invalid={problem ? true : undefined}
                        aria-describedby={problem ? `day-${weekday}-error` : undefined}
                        value={range[side]}
                        onChange={(value) => edit(index, { [side]: value })}
                      />
                    ))}
                    <button
                      type="button"
                      aria-label={`امسح الفترة ${order + 1} من ${WEEKDAYS[weekday]}`}
                      className="grid size-touch shrink-0 place-items-center rounded-field text-ink-2 hover:bg-raised"
                      onClick={() => onChange((all) => all.filter((_, i) => i !== index))}
                    >
                      <Trash2 aria-hidden className="size-icon" strokeWidth={1.5} />
                    </button>
                  </span>
                ))}
                {problem && (
                  <p id={`day-${weekday}-error`} className="text-13 text-alarm">
                    {problem}
                  </p>
                )}
              </div>
              <button
                type="button"
                className="link justify-self-start text-14 disabled:text-ink-3"
                disabled={ranges.length >= RANGES_A_DAY}
                aria-label={`زوّد فترة يوم ${WEEKDAYS[weekday]}`}
                onClick={() => onChange((all) => [...all, { weekday, start: '', end: '' }])}
              >
                زوّد فترة
              </button>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

type DoctorDraft = Pick<Doctor, 'nameAr' | 'nameEn' | 'specialty' | 'appointmentMinutes'>;
const LENGTHS = Array.from({ length: 23 }, (_, index) => 10 + index * 5);

function DoctorFields({
  draft,
  specialties,
  errors,
  onChange,
}: {
  draft: DoctorDraft;
  specialties: Specialties;
  errors: FieldErrors;
  onChange: (change: Partial<DoctorDraft>) => void;
}) {
  const id = useId();
  return (
    <div className="grid gap-16 tablet:grid-cols-2">
      <FormField id={`${id}-ar`} label="الاسم بالعربي" error={errors.nameAr}>
        {(field) => (
          <input
            {...field}
            className="field"
            maxLength={80}
            value={draft.nameAr}
            onChange={(event) => onChange({ nameAr: event.target.value })}
          />
        )}
      </FormField>
      <FormField id={`${id}-en`} label="الاسم بالإنجليزي" error={errors.nameEn}>
        {(field) => (
          <input
            {...field}
            className="field"
            dir="ltr"
            maxLength={80}
            value={draft.nameEn}
            onChange={(event) => onChange({ nameEn: event.target.value })}
          />
        )}
      </FormField>
      <FormField id={`${id}-specialty`} label="التخصص">
        {(field) => (
          <select
            {...field}
            className="field"
            value={draft.specialty}
            onChange={(event) => onChange({ specialty: event.target.value as Doctor['specialty'] })}
          >
            {specialties.map(({ code, nameAr }) => (
              <option key={code} value={code}>
                {nameAr}
              </option>
            ))}
          </select>
        )}
      </FormField>
      <FormField id={`${id}-length`} label="مدة الميعاد بالدقايق">
        {(field) => (
          <select
            {...field}
            className="field"
            value={draft.appointmentMinutes}
            onChange={(event) => onChange({ appointmentMinutes: Number(event.target.value) })}
          >
            {LENGTHS.map((minutes) => (
              <option key={minutes}>{minutes}</option>
            ))}
          </select>
        )}
      </FormField>
    </div>
  );
}

/** Times are saved in order, so that adding a morning range last changes nothing else. */
const inOrder = (hours: WeekdayRange[]) =>
  [...hours].sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));

function DoctorForm({ saved, specialties }: { saved: Settings['doctors'][number]; specialties: Specialties }) {
  const id = useId();
  const { doctor } = saved;
  const { draft, dirty, setDraft, reset, settle } = useDraft({
    nameAr: doctor.nameAr,
    nameEn: doctor.nameEn,
    specialty: doctor.specialty,
    appointmentMinutes: doctor.appointmentMinutes,
    active: doctor.active,
    hours: inOrder(saved.hours),
  });
  const days = Object.entries(hoursProblems(draft.hours)).map(([day, words]) => [`day${day}`, words]);
  const state = useSave(draft, dirty, {
    ...required({ nameAr: draft.nameAr, nameEn: draft.nameEn }, 2),
    ...Object.fromEntries(days),
  });

  const save = () => {
    const { hours, ...details } = draft;
    const change = Object.fromEntries(
      Object.entries(details).filter(([key, value]) => value !== doctor[key as keyof typeof details]),
    );
    const newHours = inOrder(hours);
    void state.save(async () => {
      if (Object.keys(change).length > 0) await api.changeDoctor(doctor.id, change);
      if (JSON.stringify(newHours) !== JSON.stringify(inOrder(saved.hours))) await api.setHours(doctor.id, newHours);
      settle();
    });
  };

  return (
    <EditForm state={state} dirty={dirty} onReset={reset} onSave={save}>
      <DoctorFields
        draft={draft}
        specialties={specialties}
        errors={state.errors}
        onChange={(change) => setDraft((old) => ({ ...old, ...change }))}
      />
      <div>
        <label className="flex min-h-touch items-center gap-12">
          <input
            type="checkbox"
            className="size-icon accent-ink"
            checked={draft.active}
            aria-invalid={state.errors.active ? true : undefined}
            aria-describedby={state.errors.active ? `${id}-active` : undefined}
            onChange={(event) => setDraft((old) => ({ ...old, active: event.target.checked }))}
          />
          بياخد حجوزات جديدة
        </label>
        {state.errors.active && (
          <p id={`${id}-active`} className="text-13 text-alarm">
            {state.errors.active}
          </p>
        )}
      </div>
      <HoursEditor
        hours={draft.hours}
        problems={state.errors}
        onChange={(change) => setDraft((old) => ({ ...old, hours: change(old.hours) }))}
      />
    </EditForm>
  );
}

const NEW_DOCTOR: DoctorDraft = { nameAr: '', nameEn: '', specialty: 'general', appointmentMinutes: 30 };

function NewDoctorForm({ specialties, onDone }: { specialties: Specialties; onDone: () => void }) {
  const [draft, setDraft] = useState(NEW_DOCTOR);
  const state = useSave(draft, true, required({ nameAr: draft.nameAr, nameEn: draft.nameEn }, 2));
  return (
    <EditForm
      state={state}
      dirty
      saveWord="زوّد الدكتور"
      onReset={onDone}
      onSave={() =>
        void state.save(async () => {
          await api.addDoctor(draft);
          onDone();
        })
      }
    >
      <DoctorFields
        draft={draft}
        specialties={specialties}
        errors={state.errors}
        onChange={(change) => setDraft((old) => ({ ...old, ...change }))}
      />
      <p className="text-14 text-ink-2">بعد ما تزوّده، افتح اسمه من القايمة واكتب مواعيد شغله.</p>
    </EditForm>
  );
}

function DoctorsPart({ settings }: { settings: Settings }) {
  const { session } = useDashboard();
  const id = useId();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="box">
      <ul>
        {settings.doctors.map((saved) => {
          const { doctor } = saved;
          const isOpen = open === doctor.id;
          return (
            <li key={doctor.id} className="border-line-soft p-16 not-first:border-t tablet:px-24">
              <h2 className="font-ui text-15 font-medium">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={`${id}-${doctor.id}`}
                  className="flex min-h-touch w-full flex-wrap items-center justify-between gap-x-16 text-start"
                  onClick={() => setOpen(isOpen ? null : doctor.id)}
                >
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {doctor.nameAr}
                    <span className="block text-14 font-normal text-ink-2">
                      {settings.specialties.find(({ code }) => code === doctor.specialty)?.nameAr}، الميعاد{' '}
                      {doctor.appointmentMinutes} دقيقة
                      {!doctor.active && '، الحجز متوقف'}
                      {saved.hours.length === 0 && '، من غير مواعيد شغل'}
                    </span>
                  </span>
                  <span className="font-normal text-enamel underline underline-offset-4">
                    {isOpen ? 'اقفل' : session.role === 'manager' ? 'عدّل' : 'شوف التفاصيل'}
                  </span>
                </button>
              </h2>
              {/* Hidden, not removed, so that closing a doctor does not lose what was typed. */}
              <div id={`${id}-${doctor.id}`} hidden={!isOpen} className="pt-16">
                <DoctorForm saved={saved} specialties={settings.specialties} />
              </div>
            </li>
          );
        })}
      </ul>
      {session.role === 'manager' && (
        <div className="border-t border-line-soft p-16 tablet:px-24">
          {open === 'new' ? (
            <NewDoctorForm specialties={settings.specialties} onDone={() => setOpen(null)} />
          ) : (
            <button type="button" className="button button-plain" onClick={() => setOpen('new')}>
              زوّد دكتور
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const wrongDates = (holidays: Settings['holidays']): FieldErrors =>
  Object.fromEntries(
    holidays.flatMap(({ date }, index) => {
      const path = `holidays.${index}.date`;
      if (!isDate(date)) return [[path, 'اكتب اليوم زي 30/12/2026.']];
      const isRepeated = holidays.findIndex((other) => other.date === date) < index;
      return isRepeated ? [[path, 'اليوم ده مكتوب قبل كده.']] : [];
    }),
  );

const wrongPrices = (prices: Settings['prices']): FieldErrors =>
  Object.fromEntries(
    prices.flatMap(({ priceEgp }, index) =>
      isPrice(priceEgp)
        ? []
        : [[`prices.${index}.priceEgp`, `اكتب السعر رقم صحيح من 0 لحد ${MOST_EGP}.`]],
    ),
  );

export function SettingsPage() {
  const { session } = useDashboard();
  const { data, error } = useData('settings', api.settings);
  const asked = useSearchParams().get('part');
  if (!data) {
    return (
      <>
        <h1 className="mb-20 text-30">الإعدادات</h1>
        <p role="status" className="text-ink-2">
          {error ? 'مش عارفين نجيب الإعدادات. بنحاول تاني كل 3 ثواني.' : 'بنجيب الإعدادات'}
        </p>
      </>
    );
  }

  const names = [
    { key: 'nameAr', label: 'الاسم بالعربي' },
    { key: 'nameEn', label: 'الاسم بالإنجليزي', dir: 'ltr' },
  ] as const;
  const parts: { key: string; name: string; content: ReactNode }[] = [
    { key: 'clinic', name: 'العيادة', content: <ClinicForm saved={data.clinic} /> },
    { key: 'doctors', name: 'الدكاترة', content: <DoctorsPart settings={data} /> },
    {
      key: 'holidays',
      name: 'الإجازات',
      content: (
        <ListForm
          listKey="holidays"
          saved={data.holidays}
          columns={[{ key: 'date', label: 'اليوم', type: 'date' }, ...names]}
          blank={{ date: '', nameAr: '', nameEn: '' }}
          words={{ empty: 'مفيش إجازات مكتوبة. زوّد الأيام اللي العيادة كلها هتقفل فيها.', add: 'زوّد إجازة' }}
          most={60}
          onSave={api.setHolidays}
          check={wrongDates}
        />
      ),
    },
    {
      key: 'prices',
      name: 'الأسعار',
      content: (
        <ListForm
          listKey="prices"
          saved={data.prices}
          columns={[...names, { key: 'priceEgp', label: 'السعر بالجنيه', type: 'price' }]}
          blank={{ nameAr: '', nameEn: '', priceEgp: 0 }}
          words={{ empty: 'مفيش أسعار مكتوبة. زوّد الخدمات عشان المتصل يعرف سعرها.', add: 'زوّد خدمة' }}
          most={50}
          onSave={api.setPrices}
          check={wrongPrices}
        />
      ),
    },
    {
      key: 'insurers',
      name: 'التأمين',
      content: (
        <ListForm
          listKey="insurers"
          saved={data.insurers}
          columns={[...names]}
          blank={{ nameAr: '', nameEn: '' }}
          words={{ empty: 'مفيش شركات تأمين مكتوبة. زوّد الشركات اللي العيادة بتتعامل معاها.', add: 'زوّد شركة' }}
          most={50}
          onSave={api.setInsurers}
        />
      ),
    },
  ];
  const current = parts.find(({ key }) => key === asked) ?? parts[0]!;

  return (
    <div className="max-w-wide">
      <h1 className="mb-12 text-30">الإعدادات</h1>
      {session.role !== 'manager' && (
        <p className="mb-12 text-ink-2">دور موظف الاستقبال بيشوف الإعدادات بس. عشان تعدّل، غيّر الدور لمدير من فوق.</p>
      )}
      <nav aria-label="أقسام الإعدادات" className="mb-20">
        <ul className="flex flex-wrap gap-x-20">
          {parts.map(({ key, name }) => (
            <li key={key}>
              <button
                type="button"
                aria-current={key === current.key ? 'page' : undefined}
                className={`min-h-touch underline-offset-4 ${
                  key === current.key ? 'font-medium' : 'text-enamel underline'
                }`}
                onClick={() => window.history.replaceState(null, '', `/settings?part=${key}`)}
              >
                {name}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      {/* All parts stay on the page, so that moving between them does not lose what was typed. */}
      {parts.map(({ key, name, content }) => (
        <section key={key} aria-label={name} hidden={key !== current.key}>
          {content}
        </section>
      ))}
    </div>
  );
}
