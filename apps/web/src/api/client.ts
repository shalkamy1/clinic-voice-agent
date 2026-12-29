import type {
  Appointment,
  AppointmentChange,
  Callback,
  CallbackStatus,
  CallDetail,
  CallSummary,
  Clinic,
  DoctorChange,
  ErrorCode,
  ErrorDetails,
  FreeTimes,
  Holiday,
  Insurer,
  NewAppointment,
  NewDoctor,
  Price,
  Role,
  Schedule,
  Session,
  Settings,
  Stats,
  Updates,
  WeekdayRange,
} from './types';

/**
 * `network` covers no connection, no answer in time, and any answer that does not follow the contract.
 * A change that ends this way may still have been saved.
 */
export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode | 'network',
    readonly details: ErrorDetails = {},
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

export function isSessionOver(error: unknown): boolean {
  return error instanceof ApiError && (error.code === 'no_session' || error.code === 'session_expired');
}

/** A request without an answer by then has failed. Otherwise an old page would go on looking current. */
export const ANSWER_WITHIN_MS = 5000;

async function send<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response;
  let data: unknown;
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(), ANSWER_WITHIN_MS);
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      signal: signal ? AbortSignal.any([signal, late.signal]) : late.signal,
      cache: 'no-store',
      ...(body === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    data = await response.json();
  } catch {
    throw new ApiError('network');
  } finally {
    clearTimeout(timer);
  }
  if (response.ok) return data as T;
  const error = (data as { error?: { code?: ErrorCode; details?: ErrorDetails } } | null)?.error;
  throw new ApiError(error?.code ?? 'network', error?.details);
}

const query = (values: Record<string, string | undefined>) =>
  `?${new URLSearchParams(Object.entries(values).filter((pair): pair is [string, string] => !!pair[1]))}`;

export const api = {
  startSession: () => send<Session>('POST', '/session'),
  session: (signal?: AbortSignal) => send<Session>('GET', '/session', undefined, signal),
  setRole: (role: Role) => send<Session>('PUT', '/session/role', { role }),
  updates: () => send<Updates>('GET', '/updates'),

  schedule: (date: string, signal?: AbortSignal) =>
    send<Schedule>('GET', `/schedule${query({ date })}`, undefined, signal),
  freeTimes: (
    ask: { doctorId: string; date: string; ignoreAppointmentId?: string | undefined },
    signal?: AbortSignal,
  ) => send<FreeTimes>('GET', `/availability${query(ask)}`, undefined, signal),
  addAppointment: (appointment: NewAppointment) => send<Appointment>('POST', '/appointments', appointment),
  changeAppointment: (id: string, change: AppointmentChange) =>
    send<Appointment>('PATCH', `/appointments/${id}`, change),
  cancelAppointment: (id: string) => send<Appointment>('POST', `/appointments/${id}/cancel`),

  calls: (signal?: AbortSignal) => send<{ calls: CallSummary[] }>('GET', '/calls', undefined, signal),
  call: (id: string, signal?: AbortSignal) =>
    send<CallDetail>('GET', `/calls/${encodeURIComponent(id)}`, undefined, signal),
  callbacks: (signal?: AbortSignal) =>
    send<{ callbacks: Callback[] }>('GET', '/callbacks', undefined, signal),
  setCallbackStatus: (id: string, status: CallbackStatus) =>
    send<Callback>('PATCH', `/callbacks/${id}`, { status }),
  stats: (signal?: AbortSignal) => send<Stats>('GET', '/stats', undefined, signal),

  settings: (signal?: AbortSignal) => send<Settings>('GET', '/settings', undefined, signal),
  setClinic: (clinic: Clinic) => send<Settings>('PUT', '/settings/clinic', clinic),
  addDoctor: (doctor: NewDoctor) => send<Settings>('POST', '/settings/doctors', doctor),
  changeDoctor: (id: string, change: DoctorChange) =>
    send<Settings>('PATCH', `/settings/doctors/${id}`, change),
  setHours: (id: string, hours: WeekdayRange[]) =>
    send<Settings>('PUT', `/settings/doctors/${id}/hours`, { hours }),
  setHolidays: (holidays: Holiday[]) => send<Settings>('PUT', '/settings/holidays', { holidays }),
  setPrices: (prices: Price[]) => send<Settings>('PUT', '/settings/prices', { prices }),
  setInsurers: (insurers: Insurer[]) => send<Settings>('PUT', '/settings/insurers', { insurers }),
};
