'use client';

import { useRef, useState } from 'react';
import { api, ApiError } from '@/api/client';
import type { Appointment, Attendance } from '@/api/types';
import { attendanceWords, errorWords } from '@/lib/words';
import { useDashboard } from './dashboard';

const CHOICES: [Attendance, string][] = [
  ['attended', attendanceWords.attended],
  ['missed', attendanceWords.missed],
  [null, attendanceWords.none],
];

/** Did the patient come? A press is saved at once, because there is nothing else to fill in. */
export function AttendancePicker({ appointment }: { appointment: Appointment }) {
  const { refresh } = useDashboard();
  // The form keeps the appointment as it was when it opened, so the mark is kept here.
  const [mark, setMark] = useState(appointment.attendance);
  const [error, setError] = useState<string>();
  const saving = useRef(false);
  const press = async (attendance: Attendance) => {
    if (saving.current || attendance === mark) return;
    saving.current = true;
    setError(undefined);
    try {
      setMark((await api.setAttendance(appointment.id, attendance)).attendance);
      refresh();
    } catch (reason) {
      setError(errorWords(reason instanceof ApiError ? reason : new ApiError('network')));
    }
    saving.current = false;
  };
  return (
    <div>
      <div role="group" aria-label="الحضور" className="flex flex-wrap gap-8">
        {CHOICES.map(([value, word]) => (
          <button
            key={word}
            type="button"
            aria-pressed={mark === value}
            className={`button border ${mark === value ? 'border-enamel bg-enamel-soft' : 'border-line bg-sheet text-ink-2 hover:bg-raised'}`}
            onClick={() => void press(value)}
          >
            {word}
          </button>
        ))}
      </div>
      {/* Always in the page, so that a screen reader reads the words when they appear. */}
      <p role="status" className="text-13 text-ink-3 not-empty:mt-4">
        {mark === 'missed' && 'المتابعة بتاعته في صفحة المريض.'}
      </p>
      {error && (
        <p role="alert" className="mt-4 text-13 text-alarm">
          {error}
        </p>
      )}
    </div>
  );
}
