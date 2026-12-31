// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, ApiError } from '@/api/client';
import { DashboardProvider } from '@/components/dashboard';
import { PatientPage } from '@/components/patient';
import { CallSound } from '@/lib/call-sound';

class Socket {
  static OPEN = 1;
  static last: Socket;
  readyState = 1;
  sent: unknown[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) {
    Socket.last = this;
  }
  send(data: unknown) {
    this.sent.push(typeof data === 'string' ? JSON.parse(data) : data);
  }
  close() {
    this.readyState = 3;
  }
  tell(message: object) {
    act(() => this.onmessage?.({ data: JSON.stringify(message) }));
  }
}

const speaker = { play: vi.fn(), stop: vi.fn(), close: vi.fn(), whenHeard: vi.fn((done: () => void) => done()),
  microphones: vi.fn(async () => ({ all: [{ id: 'out', name: 'External' }, { id: 'in', name: 'Internal' }], used: 'out' })),
  useMicrophone: vi.fn(async () => {}),
};
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await act(async () => {});
};
const open = async () => {
  render(<DashboardProvider fallback={() => null}><PatientPage /></DashboardProvider>);
  await act(async () => {});
  await act(async () => {});
};
const mona = { id: 'a1', name: 'منى أحمد', phone: '01112345678' };
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const ready = { type: 'ready', callId: 'c1', seconds: 180 };

beforeEach(() => {
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  vi.stubGlobal('WebSocket', Socket);
  vi.spyOn(api, 'session').mockResolvedValue({
    clinicId: 'c', role: 'manager', clinicNameAr: '', clinicNameEn: '',
    now: '2026-12-28T12:00:00+02:00', expiresAt: '2026-12-29T12:00:00+02:00',
  });
  vi.spyOn(api, 'updates').mockResolvedValue({ revision: 1, newCallbacks: 0, openEmergencies: [] });
  vi.spyOn(api, 'account').mockResolvedValue({ account: null });
  vi.spyOn(api, 'accountCalls').mockResolvedValue({ calls: [] });
  vi.spyOn(CallSound, 'open').mockResolvedValue(speaker as unknown as CallSound);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('a typed call shows both sides, and links to what was saved', async () => {
  await open();
  await press('اكتب رسالة');
  const socket = Socket.last;
  expect(socket.url).toBe('ws://localhost:3102/chat');
  expect(CallSound.open).not.toHaveBeenCalled();
  socket.tell(ready);
  socket.tell({ type: 'say', text: 'أهلاً بحضرتك' });
  fireEvent.change(screen.getByLabelText('رسالتك'), { target: { value: ' عايز ميعاد ' } });
  await press('ابعت');
  expect(socket.sent).toEqual([{ type: 'typed', text: 'عايز ميعاد' }]);
  expect(screen.getByText('عايز ميعاد')).toBeTruthy();
  expect(screen.getByText('بيكتب')).toBeTruthy();
  socket.tell({ type: 'say', text: 'تم الحجز' });
  await press('اقفل المحادثة');
  expect(socket.sent.at(-1)).toEqual({ type: 'hangup' });
  socket.tell({ type: 'ended', callId: 'c1', saved: true, result: 'booked' });
  expect(screen.getByText(/اتحجز ميعاد/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'افتح سجل المكالمة' }).getAttribute('href')).toBe('/calls/c1');
  expect(screen.getByRole('link', { name: 'افتح جدول المواعيد' })).toBeTruthy();
});

test('a spoken call reports what was heard, and stops when the patient speaks over it', async () => {
  await open();
  await press('اتصل بالصوت');
  const socket = Socket.last;
  expect(socket.url).toBe('ws://localhost:3102/voice');
  socket.tell(ready);
  socket.tell({ type: 'say', id: 1, text: 'أهلاً' });
  expect(screen.getByText(/تقدر تقاطعه/)).toBeTruthy();
  act(() => socket.onmessage?.({ data: new ArrayBuffer(4) }));
  expect(speaker.play).toHaveBeenCalledOnce();
  socket.tell({ type: 'stop', again: true });
  expect(screen.getByText(/تقدر تقاطعه/)).toBeTruthy();
  socket.tell({ type: 'said', id: 1 });
  expect(socket.sent).toContainEqual({ type: 'played', id: 1 });
  expect(screen.getByText('سامعك، اتكلم')).toBeTruthy();
  socket.tell({ type: 'stop' });
  expect(speaker.stop).toHaveBeenCalled();
  socket.tell({ type: 'heard', text: 'الكشف بكام؟' });
  expect(screen.getByText('الكشف بكام؟')).toBeTruthy();
});

test('a microphone with no voice in it is named, and another can be chosen in the call', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  await open();
  await press('اتصل بالصوت');
  const hear = (level: number) => act(() => vi.mocked(CallSound.open).mock.calls[0]![0](new ArrayBuffer(4), level));
  Socket.last.tell(ready);
  Socket.last.tell({ type: 'say', id: 1, text: 'أهلاً' });
  clock.mockReturnValue(9000);
  hear(0);
  expect(screen.queryByRole('alert')).toBeNull(); // the receptionist is speaking
  Socket.last.tell({ type: 'said', id: 1 });
  clock.mockReturnValue(15_000);
  hear(0);
  expect(screen.getByRole('alert').textContent).toContain('مش واصل');
  const list = screen.getByLabelText<HTMLSelectElement>('المايك');
  expect(list.value).toBe('out');
  fireEvent.change(list, { target: { value: 'in' } });
  await act(async () => {});
  expect(speaker.useMicrophone).toHaveBeenCalledWith('in');
  expect(list.value).toBe('in');
  expect(screen.queryByRole('alert')).toBeNull();
  speaker.useMicrophone.mockRejectedValueOnce(new Error('gone'));
  fireEvent.change(list, { target: { value: 'out' } });
  await act(async () => {});
  expect(list.value).toBe('in');
  expect(screen.getByRole('alert').textContent).toContain('ما اشتغلش');
});

test('each trouble says what to do', async () => {
  await open();
  await press('اكتب رسالة');
  act(() => Socket.last.onclose?.());
  expect(screen.getByRole('alert').textContent).toContain('clinic_ai.voice_server');
  await press('اكتب رسالة');
  Socket.last.tell({ type: 'refused', code: 'visitor_limit_reached', resetsAt: '2026-12-29T00:00:00+02:00' });
  expect(screen.getByRole('alert').textContent).toContain('التلات 29 ديسمبر');
  vi.mocked(CallSound.open).mockRejectedValue(new DOMException('no', 'NotAllowedError'));
  await press('اتصل بالصوت');
  expect(screen.getByRole('alert').textContent).toContain('المتصفح مانع المايك');
});

test('a guest is told that nothing is kept, and sees the history after logging in', async () => {
  vi.mocked(api.accountCalls).mockResolvedValue({
    calls: [{ id: 'old', startedAt: '2026-12-28T11:00:00+02:00', state: 'ended', result: 'booked' }],
  });
  const logIn = vi.spyOn(api, 'logIn').mockRejectedValueOnce(new ApiError('wrong_login')).mockResolvedValue({ account: mona });
  await open();
  expect(screen.getByText(/داخل كضيف/)).toBeTruthy();
  expect(api.accountCalls).not.toHaveBeenCalled();
  await press('سجّل دخول');
  fill('رقم الموبايل', '01112345678');
  fill('الباسورد', 'made-up-password');
  await press('ادخل');
  expect(screen.getByRole('alert').textContent).toBe('الرقم أو الباسورد غلط.');
  await press('ادخل');
  expect(logIn).toHaveBeenLastCalledWith({ phone: '01112345678', password: 'made-up-password' });
  expect(screen.getByText(/منى أحمد/)).toBeTruthy();
  expect(screen.getByRole('link', { name: /اتحجز ميعاد/ }).getAttribute('href')).toBe('/patient/history/old');

  vi.spyOn(api, 'logOut').mockResolvedValue({ account: null });
  await press('اخرج');
  expect(screen.queryByRole('link', { name: /اتحجز ميعاد/ })).toBeNull();
  expect(screen.getByText(/داخل كضيف/)).toBeTruthy();
});

test('a new account needs a name, a number and eight characters', async () => {
  const register = vi.spyOn(api, 'register').mockResolvedValue({ account: mona });
  await open();
  await press('اعمل حساب');
  fill('الباسورد', '1234567');
  await press('اعمل الحساب');
  expect(register).not.toHaveBeenCalled();
  expect(screen.getAllByRole('textbox').filter((field) => field.getAttribute('aria-invalid'))).toHaveLength(2);
  expect(screen.getByLabelText('الباسورد').getAttribute('aria-invalid')).toBe('true');
  fill('اسمك', ' منى أحمد ');
  fill('رقم الموبايل', '01112345678');
  fill('الباسورد', 'made-up-password');
  await press('اعمل الحساب');
  expect(register).toHaveBeenCalledWith({ name: 'منى أحمد', phone: '01112345678', password: 'made-up-password' });
  expect(screen.getByText(/لسه مفيش محادثات محفوظة/)).toBeTruthy();
});

test('nobody changes the account in the middle of a call', async () => {
  await open();
  await press('اكتب رسالة');
  Socket.last.tell(ready);
  expect(screen.queryByRole('button', { name: 'سجّل دخول' })).toBeNull();
  expect(screen.getByText(/داخل كضيف/)).toBeTruthy();
});
