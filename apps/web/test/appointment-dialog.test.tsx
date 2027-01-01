// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, ApiError } from '@/api/client';
import type { Appointment, Doctor } from '@/api/types';
import { AppointmentDialog } from '@/components/appointment-dialog';
import { DashboardProvider } from '@/components/dashboard';

type Availability = Awaited<ReturnType<typeof api.freeTimes>>;
const doctor: Doctor = { id: 'mona', nameAr: 'د. منى السيد', nameEn: 'Dr. Mona', specialty: 'general', appointmentMinutes: 30, active: true };
const free = (...times: string[]): Availability => ({
  slots: times.map((time) => ({
    doctorId: 'mona', doctorNameAr: '', doctorNameEn: '', labelAr: '', labelEn: '',
    startsAt: `2026-12-30T${time}:00+02:00`, endsAt: `2026-12-30T${time}:00+02:00`,
  })),
  reason: times.length > 0 ? null : 'taken',
});
const NO_TIME = 'اختار وقت من الأوقات الفاضية.';
const EARLY = 'لسه الأوقات الفاضية ما ظهرتش. احفظ تاني لما تظهر.';

let answer: { resolve: (found: Availability) => void; reject: (error: ApiError) => void };
let revision = 1;
beforeEach(() => {
  vi.useFakeTimers();
  revision = 1;
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.spyOn(api, 'session').mockResolvedValue({
    clinicId: 'c', role: 'manager', clinicNameAr: '', clinicNameEn: '',
    now: '2026-12-28T12:00:00+02:00', expiresAt: '2026-12-29T12:00:00+02:00',
  });
  vi.spyOn(api, 'updates').mockImplementation(async () => ({ revision, newCallbacks: 0, openEmergencies: [] }));
  vi.spyOn(api, 'freeTimes').mockImplementation(() => new Promise((resolve, reject) => { answer = { resolve, reject }; }));
  vi.spyOn(api, 'addAppointment').mockReturnValue(new Promise(() => {}));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const open = async (minute?: number) => {
  render(
    <DashboardProvider fallback={() => null}>
      <AppointmentDialog
        paper={{ kind: 'new', doctorId: 'mona', date: '2026-12-30', ...(minute === undefined ? {} : { minute }) }}
        doctors={[doctor]}
        onClose={() => {}}
      />
    </DashboardProvider>,
  );
  await wait(0);
  fireEvent.change(screen.getByLabelText('اسم المريض'), { target: { value: 'سمير فؤاد' } });
  fireEvent.change(screen.getByLabelText('رقم الموبايل'), { target: { value: '01000000044' } });
};
const save = () => fireEvent.click(screen.getByText('احجز الميعاد'));
const arrive = async (found: Availability) => {
  answer.resolve(found);
  await wait(0);
};
const timeIsWrong = () => screen.getByLabelText('الساعة').getAttribute('aria-invalid') === 'true';

test('saving before the free times arrive asks to wait, and the next press saves the wanted time', async () => {
  await open(10 * 60);
  save();
  expect(screen.getByRole('status').textContent).toBe(EARLY);
  expect(screen.queryByText(NO_TIME)).toBeNull();
  expect(timeIsWrong()).toBe(false);
  expect(api.addAppointment).not.toHaveBeenCalled();

  await arrive(free('09:30', '10:00'));
  expect(screen.getByRole('status').textContent).toBe('');
  expect(timeIsWrong()).toBe(false);
  save();
  expect(api.addAppointment).toHaveBeenCalledWith(expect.objectContaining({ startsAt: '2026-12-30T10:00:00+02:00' }));
});

test('a lost connection while the times load is not the fault of the person', async () => {
  await open(10 * 60);
  answer.reject(new ApiError('network'));
  await wait(0);
  save();
  expect(screen.queryByText(NO_TIME)).toBeNull();
  expect(screen.getByRole('status').textContent).toBe(EARLY);
});

test('a missing time is an error, until the wanted time becomes free', async () => {
  await open(10 * 60);
  await arrive(free('09:30'));
  save();
  expect(screen.getByText(NO_TIME)).toBeTruthy();
  expect(timeIsWrong()).toBe(true);

  revision = 2;
  await wait(3000);
  await arrive(free('09:30', '10:00'));
  expect(screen.queryByText(NO_TIME)).toBeNull();
  expect(timeIsWrong()).toBe(false);
});

describe('did the patient come', () => {
  const visit = (time: string, attendance: Appointment['attendance'] = null): Appointment => ({
    id: 'a', patientId: 'p', doctorId: 'mona', doctorNameAr: doctor.nameAr, doctorNameEn: '', patientName: 'سمير فؤاد',
    patientPhone: '01000000044', startsAt: `2026-12-28T${time}:00+02:00`, endsAt: `2026-12-28T${time}:00+02:00`,
    status: 'booked', attendance, source: 'dashboard',
  });
  const show = async (appointment: Appointment) => {
    render(
      <DashboardProvider fallback={() => null}>
        <AppointmentDialog paper={{ kind: 'change', appointment }} doctors={[doctor]} onClose={() => {}} />
      </DashboardProvider>,
    );
    await wait(0);
  };
  const pressed = () => screen.getAllByRole('button', { pressed: true, hidden: true }).map((button) => button.textContent);

  test('it is asked only after the start time', async () => {
    await show(visit('12:30'));
    expect(screen.queryByText('ماجاش')).toBeNull();
  });

  test('a press is saved at once and stays pressed', async () => {
    const save = vi.spyOn(api, 'setAttendance').mockImplementation(async (_, attendance) => visit('11:00', attendance));
    await show(visit('11:00'));
    expect(pressed()).toEqual(['لسه متعلّمش']);
    fireEvent.click(screen.getByText('ماجاش'));
    await wait(0);
    expect(save).toHaveBeenCalledWith('a', 'missed');
    expect(pressed()).toEqual(['ماجاش']);
    fireEvent.click(screen.getByText('لسه متعلّمش'));
    await wait(0);
    expect(save).toHaveBeenLastCalledWith('a', null);
    expect(pressed()).toEqual(['لسه متعلّمش']);
  });

  test('a mark that was not saved is not shown, and it says why', async () => {
    vi.spyOn(api, 'setAttendance').mockRejectedValue(new ApiError('network'));
    await show(visit('11:00', 'attended'));
    fireEvent.click(screen.getByText('ماجاش'));
    await wait(0);
    expect(pressed()).toEqual(['حضر']);
    expect(screen.getByRole('alert', { hidden: true }).textContent).toContain('مفيش رد من السيرفر');
  });
});
