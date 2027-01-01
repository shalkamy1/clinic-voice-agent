'use client';

import { ChevronLeft, ChevronRight, Phone } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/api/client';
import type { Appointment, Doctor, Schedule } from '@/api/types';
import { buildBook, summarise } from '@/lib/book';
import { addDays, BOOKING_DAYS, isDate, timeOf, toMinutes } from '@/lib/time';
import { useIsPhone } from '@/lib/use-phone';
import { appointmentsWord, clock, count, dayLabel } from '@/lib/words';
import { AppointmentDialog, type Paper } from './appointment-dialog';
import { BookView, EmptyLines } from './book-view';
import { CallbackList, Emergencies } from './callbacks';
import { useData, useDashboard } from './dashboard';
import { CalendarButton } from './typed-field';

/** Appointments made on the phone since this day was opened. They fade in once. */
function useFreshIds(schedule: Schedule | undefined): ReadonlySet<string> {
  const [seen, setSeen] = useState<{ schedule: Schedule; ids: Set<string>; fresh: Set<string> }>();
  if (schedule && seen?.schedule !== schedule) {
    const all = schedule.doctors.flatMap(({ appointments }) => appointments);
    const old = seen?.schedule.date === schedule.date ? seen.ids : null;
    const fresh = old ? all.filter(({ id, source }) => source === 'ai' && !old.has(id)) : [];
    setSeen({
      schedule,
      ids: new Set([...(old ?? []), ...all.map(({ id }) => id)]),
      fresh: new Set(fresh.map(({ id }) => id)),
    });
  }
  return seen?.fresh ?? new Set();
}

export function SchedulePage() {
  const { now, nowMs } = useDashboard();
  const asked = useSearchParams().get('date');
  const date = isDate(asked) ? asked : now.date;
  const goTo = (next: string) => {
    window.history.pushState(null, '', next === now.date ? '/schedule' : `/schedule?date=${next}`);
  };

  const day = useData(`schedule ${date}`, (signal) => api.schedule(date, signal));
  const settings = useData('settings', api.settings).data;
  const callbacks = useData('callbacks', async (signal) => (await api.callbacks(signal)).callbacks);
  const freshIds = useFreshIds(day.data);

  const isPhone = useIsPhone();
  const [pickedDoctor, setPickedDoctor] = useState<string | null>(null);
  const [paper, setPaper] = useState<Paper | null>(null);

  const doctors = day.data?.doctors ?? [];
  const working = doctors.find(({ hours }) => hours.length > 0) ?? doctors[0];
  const oneDoctor = doctors.find(({ doctor }) => doctor.id === pickedDoctor) ?? working;
  const book = day.data && buildBook(day.data, now, isPhone ? oneDoctor?.doctor.id : undefined);
  const summary = day.data && summarise(day.data, now);
  const byPhone = doctors.some(({ appointments }) => appointments.some(({ source }) => source === 'ai'));

  const specialtyOf = (doctor: Doctor) =>
    settings?.specialties.find(({ code }) => code === doctor.specialty)?.nameAr ?? '';
  const bookable = date >= now.date && date <= addDays(now.date, BOOKING_DAYS);

  const actions = {
    onBook: (doctor: Doctor, minute: number) => setPaper({ kind: 'new', doctorId: doctor.id, date, minute }),
    onOpen: (appointment: Appointment) => setPaper({ kind: 'change', appointment }),
  };

  return (
    <div className="flex flex-col gap-20 desk:grid desk:grid-cols-[minmax(0,1fr)_var(--spacing-aside)] desk:grid-rows-[auto_1fr] desk:gap-24">
      <div className="desk:col-start-2 desk:row-start-1">
        <Emergencies callbacks={callbacks.data} />
      </div>

      <section aria-labelledby="day" className="min-w-0 desk:col-start-1 desk:row-span-2 desk:row-start-1">
        <div className="mb-20 flex flex-wrap items-center gap-x-8 gap-y-12">
          <div className="flex items-center gap-8 max-tablet:w-full">
            <button
              type="button"
              aria-label="اليوم اللي قبله"
              className="grid size-touch place-items-center rounded-field text-ink-2 hover:bg-line-soft"
              onClick={() => goTo(addDays(date, -1))}
            >
              <ChevronRight aria-hidden className="size-icon" strokeWidth={1.5} />
            </button>
            <h1 id="day" className="text-30 max-tablet:flex-1 max-tablet:text-center" aria-live="polite">
              {dayLabel(date)}
            </h1>
            <button
              type="button"
              aria-label="اليوم اللي بعده"
              className="grid size-touch place-items-center rounded-field text-ink-2 hover:bg-line-soft"
              onClick={() => goTo(addDays(date, 1))}
            >
              <ChevronLeft aria-hidden className="size-icon" strokeWidth={1.5} />
            </button>
            <CalendarButton value={date} className="hover:bg-line-soft" onPick={goTo} />
          </div>
          {date !== now.date && (
            <button type="button" className="link" onClick={() => goTo(now.date)}>
              ارجع للنهارده
            </button>
          )}
          <p className="text-ink-2 max-tablet:flex-1">
            {summary && count(summary.total, appointmentsWord)}
            {summary?.next && (
              <>
                ، والدور الجاي{' '}
                <a className="link" href={`#t-${toMinutes(timeOf(summary.next.startsAt))}`}>
                  {clock(timeOf(summary.next.startsAt))}
                </a>
              </>
            )}
          </p>
          <button
            type="button"
            className="button button-main ms-auto"
            onClick={() =>
              setPaper({
                kind: 'new',
                doctorId: isPhone ? oneDoctor?.doctor.id : undefined,
                date: bookable ? date : now.date,
              })
            }
          >
            ميعاد جديد
          </button>
        </div>

        {isPhone && doctors.length > 1 && (
          <div role="group" aria-label="الدكتور" className="mb-12 flex flex-wrap gap-8">
            {doctors.map(({ doctor }) => {
              const here = doctor.id === oneDoctor?.doctor.id;
              return (
                <button
                  key={doctor.id}
                  type="button"
                  aria-pressed={here}
                  onClick={() => setPickedDoctor(doctor.id)}
                  className={`min-h-touch min-w-0 flex-1 basis-1/4 rounded-field border px-8 py-8 text-14 [overflow-wrap:anywhere] ${
                    here ? 'border-ink bg-ink text-white' : 'border-line bg-sheet text-ink-2'
                  }`}
                >
                  {doctor.nameAr}
                </button>
              );
            })}
          </div>
        )}

        {day.data?.holiday && (
          <p className="mb-12">العيادة إجازة في اليوم ده: {day.data.holiday.nameAr}. مفيش حجز جديد فيه.</p>
        )}
        {book ? (
          <BookView
            book={book}
            specialtyOf={specialtyOf}
            actions={actions}
            selectedId={paper?.kind === 'change' ? paper.appointment.id : undefined}
            freshIds={freshIds}
            nowMs={nowMs}
          />
        ) : day.data ? (
          !day.data.holiday && (
            <p className="box p-16">
              {isPhone && doctors.length > 1
                ? 'مفيش شغل للدكتور في اليوم ده. اختار دكتور تاني، أو يوم تاني من فوق.'
                : 'مفيش دكاترة شغالين في اليوم ده. اختار يوم تاني من فوق، أو زوّد مواعيد شغل من الإعدادات.'}
            </p>
          )
        ) : day.error ? (
          <p role="status" className="box p-16">
            مش عارفين نجيب مواعيد اليوم ده. بنحاول تاني كل 3 ثواني.
          </p>
        ) : (
          <EmptyLines label="بنفتح مواعيد اليوم" />
        )}
        {byPhone && (
          <p className="mt-12 flex items-center gap-8 text-13 text-ink-3">
            <Phone aria-hidden className="size-icon shrink-0 text-enamel" strokeWidth={1.5} />
            اتحجز بالتليفون مع موظف الاستقبال الآلي
          </p>
        )}
      </section>

      <div className="desk:col-start-2 desk:row-start-2">
        <CallbackList callbacks={callbacks.data} failed={!!callbacks.error} />
      </div>

      {paper && settings && (
        <AppointmentDialog
          key={paper.kind === 'change' ? paper.appointment.id : 'new'}
          paper={paper}
          doctors={settings.doctors.map(({ doctor }) => doctor)}
          onClose={() => setPaper(null)}
        />
      )}
    </div>
  );
}
