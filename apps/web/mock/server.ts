/**
 * A stand-in for apps/api, for developing and testing the website alone. It follows
 * docs/openapi.yaml and the seed in docs/ARCHITECTURE.md, and keeps everything in memory.
 * Nothing in src/ may import it. It checks less than the real API does.
 *
 *   npm run mock             starts it on port 3199
 *   MOCK_NOW=<ISO instant>   starts its clock there
 *   POST /__mock/<name>      makes something happen, see `controls` below
 */
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { components } from '../src/api/schema';

type Schemas = components['schemas'];
type Appointment = Schemas['Appointment'];
type Settings = Schemas['Settings'];
type Slot = Schemas['Slot'];
type Reason = Schemas['UnavailableReason'];
type Code = Schemas['ErrorCode'];

// ---- Clock and dates in Cairo -------------------------------------------------------------

const startedAt = Date.now();
const firstNow = process.env.MOCK_NOW ? Date.parse(process.env.MOCK_NOW) : startedAt;
const nowMs = () => firstNow + (Date.now() - startedAt);

const cairo = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Cairo', hourCycle: 'h23', timeZoneName: 'longOffset',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
function instant(epoch: number): string {
  const p = Object.fromEntries(cairo.formatToParts(epoch).map(({ type, value }) => [type, value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${p.timeZoneName?.slice(3)}`;
}
/** Cairo wall time to an instant. Tries both offsets Cairo uses. */
function at(date: string, minutes: number): string {
  const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  for (const offset of ['+02:00', '+03:00']) {
    const found = instant(Date.parse(`${date}T${time}:00${offset}`));
    if (found.startsWith(`${date}T${time}`)) return found;
  }
  return instant(Date.parse(`${date}T${time}:00+03:00`));
}
const addDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const today = () => instant(nowMs()).slice(0, 10);

const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const DAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function labels(startsAt: string) {
  const date = startsAt.slice(0, 10);
  const m = minutes(startsAt.slice(11, 16));
  const h = Math.floor(m / 60);
  const time = `${h % 12 || 12}:${String(m % 60).padStart(2, '0')}`;
  const month = Number(date.slice(5, 7)) - 1;
  return {
    labelAr: `${DAYS[weekday(date)]} ${Number(date.slice(8))} ${MONTHS[month]} الساعة ${time} ${h < 12 ? 'صباحًا' : h === 12 ? 'ظهرًا' : 'مساءً'}`,
    labelEn: `${DAYS_EN[weekday(date)]} ${Number(date.slice(8))} ${MONTHS_EN[month]} at ${time} ${h < 12 ? 'AM' : 'PM'}`,
  };
}

// ---- One clinic copy ----------------------------------------------------------------------

type Known = Pick<Schemas['Patient'], 'id' | 'name' | 'phone' | 'source' | 'createdAt' | 'possibleDuplicate'>;
type Task = Omit<Schemas['Task'], 'patientName' | 'patientPhone' | 'status'> & { appointmentId: string | null };
interface Copy {
  id: string;
  role: Schemas['Role'];
  revision: number;
  expires: number;
  settings: Settings;
  appointments: Appointment[];
  calls: Schemas['CallDetail'][];
  bookings: number;
  patients: Known[];
  notes: (Schemas['PatientNote'] & { patientId: string })[];
  tasks: Task[];
  callbackPatients: Map<string, string | null>;
  accounts: (Schemas['Account'] & { password: string; tries: number })[];
  /** Call ID to account ID */
  callsOf: Map<string, string>;
}
const copies = new Map<string, Copy>();
let broken = false;
let full = false;
let silent = false;

const NAMES = ['أحمد سمير', 'فاطمة حسن', 'محمود علي', 'نورا إبراهيم', 'يوسف خالد', 'هدى مصطفى', 'عمر فاروق', 'سلمى طارق', 'حسن عبد الله', 'ليلى أشرف', 'مروان سعيد', 'دينا وائل'];
/** Only in the past, as in the seed of the real API */
const PAST_NAMES = [['كمال فتحي', '15'], ['هالة فؤاد', '13'], ['آدم كريم', '13'], ['ليان كريم', '13'], ['نهى رمزي', '16'], ['نهى رمزي السيد', '16']];

function week(days: number[], ...ranges: [string, string][]): Schemas['WeekdayRange'][] {
  return days.flatMap((day) => ranges.map(([start, end]) => ({ weekday: day, start, end })));
}

function newCopy(): Copy {
  const date = today();
  const holiday = weekday(addDays(date, 12)) === 5 ? addDays(date, 13) : addDays(date, 12);
  const doctor = (nameAr: string, nameEn: string, specialty: Schemas['SpecialtyCode'], appointmentMinutes: number, hours: Schemas['WeekdayRange'][]) =>
    ({ doctor: { id: randomUUID(), nameAr, nameEn, specialty, appointmentMinutes, active: true }, hours });
  const copy: Copy = {
    id: randomUUID(), role: 'manager', revision: 1, expires: nowMs() + 86_400_000, appointments: [], calls: [], bookings: 0,
    patients: [], notes: [], tasks: [], callbackPatients: new Map(), accounts: [], callsOf: new Map(),
    settings: {
      clinic: { nameAr: 'عيادة سنان التجريبية', nameEn: 'Senan Demo Dental Clinic', addressAr: '12 شارع النموذج، القاهرة', addressEn: '12 Example Street, Cairo', phone: '01000000000' },
      specialties: [
        { code: 'general', nameAr: 'أسنان عام', nameEn: 'General dentistry' },
        { code: 'orthodontics', nameAr: 'تقويم الأسنان', nameEn: 'Orthodontics' },
        { code: 'pediatric', nameAr: 'أسنان الأطفال', nameEn: "Children's dentistry" },
        { code: 'endodontics', nameAr: 'علاج الجذور', nameEn: 'Root canal treatment' },
        { code: 'surgery', nameAr: 'جراحة الفم', nameEn: 'Oral surgery' },
      ],
      openingHours: [],
      doctors: [
        doctor('د. منى السيد', 'Dr. Mona El-Sayed', 'general', 30, week([0, 1, 2, 3, 4, 6], ['09:00', '14:00'], ['17:00', '22:00'])),
        doctor('د. كريم عادل', 'Dr. Karim Adel', 'orthodontics', 30, week([1, 3, 6], ['16:00', '21:00'])),
        doctor('د. سارة نبيل', 'Dr. Sara Nabil', 'pediatric', 20, week([0, 2, 4], ['12:00', '18:00'])),
      ],
      holidays: [{ date: holiday, nameAr: 'إجازة تجريبية', nameEn: 'Demo holiday' }],
      prices: ([['كشف', 'Check-up', 300], ['تنظيف وتلميع', 'Cleaning and polishing', 600], ['حشو عادي', 'Filling', 800], ['علاج عصب', 'Root canal', 2000], ['خلع عادي', 'Simple extraction', 500], ['استشارة تقويم', 'Orthodontic consultation', 400]] as const)
        .map(([nameAr, nameEn, priceEgp]) => ({ nameAr, nameEn, priceEgp })),
      insurers: [{ nameAr: 'تأمين النموذج', nameEn: 'Example Insurance' }, { nameAr: 'الرعاية التجريبية', nameEn: 'Demo Care' }],
    },
  };
  setOpeningHours(copy.settings);
  const slots = (from: number) => [0, 1, 2, 3].flatMap((day) => copy.settings.doctors.flatMap(({ doctor: d }) => {
    const starts = startTimes(copy, d.id, addDays(date, from + day));
    return [1, 4, 10].flatMap((index) => starts[index] === undefined ? [] : [{ doctorId: d.id, startsAt: at(addDays(date, from + day), starts[index]) }]);
  }));
  const put = ({ doctorId, startsAt }: { doctorId: string; startsAt: string }, name: string, end: string, attendance: Appointment['attendance']) =>
    keep(copy, { ...appointment(copy, doctorId, startsAt, name, `010000000${end}`, 'seed'), attendance });
  const usual = (n: number): [string, string] => [NAMES[n % NAMES.length]!, String((n % NAMES.length) + 1).padStart(2, '0')];
  slots(-4).forEach((slot, n, { length }) => {
    const [name, end] = PAST_NAMES[n] ?? usual(n - PAST_NAMES.length);
    const made = put(slot, name!, end!, n === 0 ? 'missed' : n === length - 1 ? null : 'attended');
    if (n === 0) addMissed(copy, made, made.startsAt.slice(0, 10));
  });
  slots(0).forEach((slot, n) => put(slot, ...usual(n), null));
  return copy;
}

function setOpeningHours(settings: Settings) {
  settings.openingHours = [0, 1, 2, 3, 4, 5, 6].flatMap((day) => {
    const ranges = settings.doctors.filter((d) => d.doctor.active).flatMap((d) => d.hours).filter((r) => r.weekday === day)
      .sort((a, b) => a.start.localeCompare(b.start));
    const joined: Schemas['WeekdayRange'][] = [];
    for (const range of ranges) {
      const last = joined.at(-1);
      if (last && range.start <= last.end) last.end = range.end > last.end ? range.end : last.end;
      else joined.push({ ...range });
    }
    return joined;
  });
}

// ---- Booking rules, enough of section 5 for the screens ------------------------------------

const doctorOf = (copy: Copy, id: string) => {
  const found = copy.settings.doctors.find(({ doctor }) => doctor.id === id);
  if (!found) throw new Refusal(404, 'not_found');
  return found;
};
const holidayOn = (copy: Copy, date: string) => copy.settings.holidays.find((h) => h.date === date) ?? null;
const hoursOn = (copy: Copy, doctorId: string, date: string) =>
  holidayOn(copy, date) ? [] : doctorOf(copy, doctorId).hours.filter((r) => r.weekday === weekday(date)).sort((a, b) => a.start.localeCompare(b.start));

function startTimes(copy: Copy, doctorId: string, date: string): number[] {
  const length = doctorOf(copy, doctorId).doctor.appointmentMinutes;
  return hoursOn(copy, doctorId, date).flatMap((range) => {
    const starts: number[] = [];
    for (let s = minutes(range.start); s + length <= minutes(range.end); s += length) starts.push(s);
    return starts;
  });
}
function appointment(copy: Copy, doctorId: string, startsAt: string, patientName: string, patientPhone: string, source: Appointment['source']): Appointment {
  const { doctor } = doctorOf(copy, doctorId);
  return {
    id: randomUUID(), patientId: '', doctorId, doctorNameAr: doctor.nameAr, doctorNameEn: doctor.nameEn, patientName, patientPhone, startsAt,
    endsAt: instant(Date.parse(startsAt) + doctor.appointmentMinutes * 60_000), status: 'booked', attendance: null, source,
  };
}
/** Adds an appointment for the patient with this name and number, or for a new one. */
function keep(copy: Copy, made: Appointment): Appointment {
  const { patientName: name, patientPhone: number, source } = made;
  made.patientId ||= (known(copy, name, number) ?? addPatient(copy, name, number, source)).id;
  copy.appointments.push(made);
  return made;
}
const plain = (name: string) =>
  name.replace(/[\u064B-\u065F\u0640\u0670]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').trim().replace(/\s+/g, ' ').toLowerCase();
const firstWord = (name: string) => plain(name).split(' ')[0]!;
const known = (copy: Copy, name: string | null, number: string | null) => {
  const matches = copy.patients.filter((p) => name && p.phone === number && plain(p.name) === plain(name));
  return matches.length === 1 ? matches[0] : undefined;
};
function recomputeDuplicates(copy: Copy, number: string) {
  const rows = copy.patients.filter((p) => p.phone === number);
  rows.forEach((row, index) => {
    row.possibleDuplicate = rows.slice(0, index).some((earlier) => firstWord(earlier.name) === firstWord(row.name));
  });
}
function addPatient(copy: Copy, name: string, number: string, source: Known['source']): Known {
  const possibleDuplicate = copy.patients.some((p) => p.phone === number && firstWord(p.name) === firstWord(name));
  const made = { id: randomUUID(), name, phone: number, source, createdAt: instant(nowMs()), possibleDuplicate };
  copy.patients.push(made);
  return made;
}
function newTask(copy: Copy, made: Pick<Task, 'patientId' | 'appointmentId' | 'missedAt' | 'text' | 'dueOn'>): Task {
  const task: Task = {
    id: randomUUID(), reason: made.appointmentId ? 'missed_appointment' : 'by_hand', outcome: null, note: null,
    createdAt: instant(nowMs()), doneAt: null, ...made,
  };
  copy.tasks.push(task);
  return task;
}
function addMissed(copy: Copy, { id, patientId, startsAt }: Appointment, dueOn: string) {
  if (!copy.tasks.some((t) => t.appointmentId === id)) newTask(copy, { patientId, appointmentId: id, missedAt: startsAt, text: null, dueOn });
}
function taskNow(copy: Copy, task: Task): Schemas['Task'] {
  const { id, patientId, reason, missedAt, text: words, dueOn, outcome, note, createdAt, doneAt } = task;
  const { name, phone: number } = copy.patients.find((p) => p.id === patientId)!;
  return {
    id, patientId, patientName: name, patientPhone: number, reason, missedAt, text: words, dueOn,
    status: doneAt ? 'done' : 'open', outcome, note, createdAt, doneAt,
  };
}
function dueDate(value: unknown): string {
  const date = String(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today() || date > addDays(today(), 365)) throw invalid('dueOn', 'must be from today on');
  return date;
}
function callbackPatientId(copy: Copy, callback: Schemas['Callback']): string | null {
  return copy.callbackPatients.has(callback.id) ? (copy.callbackPatients.get(callback.id) ?? null) : (known(copy, callback.name, callback.phone)?.id ?? null);
}
function patientNow(copy: Copy, patient: Known): Schemas['Patient'] {
  const starts = copy.appointments.filter((a) => a.patientId === patient.id && a.status === 'booked').map((a) => a.startsAt).sort((a, b) => Date.parse(a) - Date.parse(b));
  const nextAppointmentAt = starts.find((s) => Date.parse(s) > nowMs()) ?? null;
  const lastAppointmentAt = starts.findLast((s) => Date.parse(s) <= nowMs()) ?? null;
  const waiting = callbacksOf(copy).some((c) => c.status !== 'done' && callbackPatientId(copy, c) === patient.id)
    || copy.tasks.some((t) => t.patientId === patient.id && !t.doneAt);
  const lastMark = copy.appointments.filter((a) => a.patientId === patient.id && a.attendance)
    .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt))[0]?.attendance;
  return { ...patient, nextAppointmentAt, lastAppointmentAt, status: waiting ? 'needs_follow_up' : nextAppointmentAt ? 'booked' : (lastMark ?? 'new') };
}
function patientDetail(copy: Copy, patient: Known): Schemas['PatientDetail'] {
  const mine = copy.appointments.filter((a) => a.patientId === patient.id).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const upcoming = mine.filter((a) => a.status === 'booked' && Date.parse(a.startsAt) > nowMs());
  const ids = new Set(mine.map((a) => a.id));
  const isMine = (c: Schemas['Callback'] | null) => !!c && callbackPatientId(copy, c) === patient.id;
  const duplicates = copy.patients
    .filter((p) => p.id !== patient.id && p.phone === patient.phone && firstWord(p.name) === firstWord(patient.name))
    .map((p) => patientNow(copy, p));
  return {
    patient: patientNow(copy, patient), duplicates, upcoming, earlier: mine.filter((a) => !upcoming.includes(a)).reverse(),
    calls: copy.calls.filter((c) => isMine(c.callback) || c.confirmations.some((m) => ids.has(m.appointmentId))).map(({ call }) => call),
    callbacks: callbacksOf(copy).filter((c) => c.status !== 'done' && isMine(c)),
    tasks: copy.tasks.filter((t) => t.patientId === patient.id)
      .sort((a, b) => Number(!!a.doneAt) - Number(!!b.doneAt) || (a.doneAt ? b.doneAt!.localeCompare(a.doneAt) : a.dueOn.localeCompare(b.dueOn)))
      .map((t) => taskNow(copy, t)),
    notes: copy.notes.filter((n) => n.patientId === patient.id).map(({ id, text: words, role, createdAt }) => ({ id, text: words, role, createdAt })).reverse(),
  };
}
function whyNot(copy: Copy, doctorId: string, startsAt: string, ignore?: string): Reason | null {
  const date = startsAt.slice(0, 10);
  const start = minutes(startsAt.slice(11, 16));
  const { doctor, hours } = doctorOf(copy, doctorId);
  const from = Date.parse(startsAt);
  const to = from + doctor.appointmentMinutes * 60_000;
  if (from <= nowMs()) return 'past';
  if (date > addDays(today(), 60)) return 'too_far';
  if (holidayOn(copy, date)) return 'holiday';
  if (!hours.some((r) => r.weekday === weekday(date))) return 'doctor_off';
  if (!hoursOn(copy, doctorId, date).some((r) => start >= minutes(r.start) && start + doctor.appointmentMinutes <= minutes(r.end))) return 'outside_hours';
  if (!startTimes(copy, doctorId, date).includes(start)) return 'not_a_start_time';
  const taken = copy.appointments.some((a) => a.id !== ignore && a.status === 'booked' && a.doctorId === doctorId && Date.parse(a.startsAt) < to && from < Date.parse(a.endsAt));
  return taken ? 'taken' : null;
}
function slot(copy: Copy, doctorId: string, startsAt: string): Slot {
  const { doctorNameAr, doctorNameEn, endsAt } = appointment(copy, doctorId, startsAt, '', '', 'seed');
  return { doctorId, doctorNameAr, doctorNameEn, startsAt, endsAt, ...labels(startsAt) };
}
function freeSlots(copy: Copy, doctorId: string, date: string, ignore?: string): Slot[] {
  return startTimes(copy, doctorId, date).map((m) => at(date, m)).filter((s) => !whyNot(copy, doctorId, s, ignore)).map((s) => slot(copy, doctorId, s));
}
function mustBeFree(copy: Copy, doctorId: string, startsAt: string, ignore?: string) {
  if (!doctorOf(copy, doctorId).doctor.active) throw new Refusal(404, 'not_found');
  const reason = whyNot(copy, doctorId, startsAt, ignore);
  if (!reason) return;
  const wanted = Date.parse(startsAt);
  const last = addDays(startsAt.slice(0, 10), 14);
  const alternatives: Slot[] = [];
  for (let date = today(); date <= last; date = addDays(date, 1)) alternatives.push(...freeSlots(copy, doctorId, date, ignore));
  alternatives.sort((a, b) => Math.abs(Date.parse(a.startsAt) - wanted) - Math.abs(Date.parse(b.startsAt) - wanted));
  throw new Refusal(409, 'slot_unavailable', { reason, alternatives: alternatives.slice(0, 2).sort((a, b) => a.startsAt.localeCompare(b.startsAt)) });
}

// ---- Checking what was sent ----------------------------------------------------------------

class Refusal extends Error {
  status: number;
  code: Code;
  details: Schemas['Error']['error']['details'];
  constructor(status: number, code: Code, details?: Schemas['Error']['error']['details']) {
    super(code);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
const invalid = (path: string, problem: string) => new Refusal(400, 'validation_failed', { fields: [{ path, problem }] });
const dialled = (text: unknown) =>
  String(text).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[\s()-]/g, '').replace(/^(?:\+20|0020|20(?=\d{10}$))/, '0');
function phone(text: unknown): string {
  const digits = dialled(text);
  if (!/^01[0125]\d{8}$/.test(digits)) throw new Refusal(400, 'invalid_phone');
  return digits;
}
function text(path: string, value: unknown, min = 1, max = 120): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if ([...trimmed].length < min || [...trimmed].length > max) throw invalid(path, `must have ${min} to ${max} characters`);
  return trimmed;
}
const bilingual = (path: string, row: { nameAr: unknown; nameEn: unknown }) =>
  ({ nameAr: text(`${path}nameAr`, row.nameAr), nameEn: text(`${path}nameEn`, row.nameEn) });

// ---- Things a test or a developer can make happen -------------------------------------------

function callWith(copy: Copy, change: { accountId?: string; result: Schemas['CallResult']; reason?: Schemas['CallbackReason']; name?: string; summary: string; minutesAgo?: number; confirmation?: Appointment; phone?: string | null }) {
  const id = randomUUID();
  if (change.accountId) copy.callsOf.set(id, change.accountId);
  const start = nowMs() - (change.minutesAgo ?? 3) * 60_000;
  const line = (n: number, speaker: 'caller' | 'assistant', words: string) =>
    ({ speaker, text: words, at: instant(start + n * 9000), hearingMs: null, thinkingMs: speaker === 'assistant' ? 640 : null, speakingMs: null });
  copy.calls.unshift({
    call: { id, startedAt: instant(start), endedAt: instant(start + 95_000), durationSeconds: 95, state: 'ended', result: change.result, summary: change.summary },
    transcript: [
      line(0, 'assistant', 'أهلًا بيك في عيادة سنان التجريبية. أنا موظف استقبال آلي، أقدر أساعدك في إيه؟'),
      line(1, 'caller', change.summary),
      line(2, 'assistant', 'تمام، ثواني أشوف.'),
    ],
    callback: change.reason
      ? { id: randomUUID(), callId: id, reason: change.reason, name: change.name ?? null, phone: change.phone === undefined ? '01000000014' : change.phone, summary: change.summary, status: 'new', createdAt: instant(start + 90_000) }
      : null,
    confirmations: change.confirmation
      ? [{ appointmentId: change.confirmation.id, textAr: `تم تأكيد حجزك في ${copy.settings.clinic.nameAr} عند ${change.confirmation.doctorNameAr} ${labels(change.confirmation.startsAt).labelAr}.`, textEn: `Your appointment at ${copy.settings.clinic.nameEn} with ${change.confirmation.doctorNameEn} is booked for ${labels(change.confirmation.startsAt).labelEn}.` }]
      : [],
  });
  copy.revision++;
}
const controls: Record<string, (body: Record<string, string>) => void> = {
  reset: () => { copies.clear(); broken = false; full = false; silent = false; },
  break: () => { broken = true; },
  repair: () => { broken = false; silent = false; },
  /** Does everything it is asked, and never answers */
  silence: () => { silent = true; },
  full: () => { full = true; },
  expire: () => copies.forEach((copy) => { copy.expires = 0; }),
  emergency: (body) => copies.forEach((copy) => callWith(copy, { result: 'emergency', reason: 'emergency', name: 'هاني سعيد', summary: 'وشه وارم ومش قادر يبلع. اتقاله يكلم 123.', ...(body.phone === 'none' ? { phone: null } : {}) })),
  callback: () => copies.forEach((copy) => callWith(copy, { result: 'handed_over', reason: 'unanswered_question', name: 'نادية حسن', summary: 'بتسأل عن تقسيط التقويم.', minutesAgo: 25 })),
  /** The AI books the first free time of the first doctor on `date` */
  booking: (body) => copies.forEach((copy) => {
    const doctor = copy.settings.doctors[0]!.doctor;
    const free = freeSlots(copy, doctor.id, body.date ?? today())[0];
    if (!free) return;
    const made = appointment(copy, doctor.id, free.startsAt, body.name ?? 'رانيا عادل', '01000000031', 'ai');
    keep(copy, made);
    copy.bookings++;
    callWith(copy, { result: 'booked', summary: 'حجز كشف.', confirmation: made });
  }),
  /** A conversation of everyone who has an account */
  chat: () => copies.forEach((copy) => copy.accounts.forEach(({ id }) => callWith(copy, { accountId: id, result: 'answered', summary: 'سألت عن سعر الكشف.' }))),
  /** Books every free time of every doctor on `date`, to see a full day */
  fill: (body) => copies.forEach((copy) => {
    copy.settings.doctors.forEach(({ doctor }) => freeSlots(copy, doctor.id, body.date ?? today()).forEach((free, i) => {
      const name = i % 5 === 0 ? 'عبد الرحمن محمد عبد العزيز السيد الشرقاوي' : NAMES[i % NAMES.length]!;
      keep(copy, appointment(copy, doctor.id, free.startsAt, name, `011000000${String(i).padStart(2, '0')}`, i % 3 === 0 ? 'ai' : 'dashboard'));
    }));
    copy.revision++;
  }),
};

// ---- The contract ---------------------------------------------------------------------------

type Body = Record<string, unknown>;
interface Request { method: string; path: string; query: URLSearchParams; body: Body; visitor: string | undefined; patient: string | undefined }
interface Answer { status: number; body: unknown; cookie?: string }
const ok = (body: unknown, status = 200): Answer => ({ status, body });

const session = (copy: Copy): Schemas['Session'] => ({
  clinicId: copy.id, role: copy.role, clinicNameAr: copy.settings.clinic.nameAr, clinicNameEn: copy.settings.clinic.nameEn,
  now: instant(nowMs()), expiresAt: instant(copy.expires),
});
const callbacksOf = (copy: Copy) => copy.calls.flatMap(({ callback }) => (callback ? [callback] : []));

function handle({ method, path, query, body, visitor, patient }: Request): Answer {
  const control = /^\/__mock\/(\w+)$/.exec(path)?.[1];
  if (control) {
    controls[control]?.(body as Record<string, string>);
    return ok({ ok: !!controls[control] });
  }
  if (broken) throw new Refusal(500, 'internal_error');
  if (path === '/v1/health') return ok({ ok: true });

  let copy = visitor ? copies.get(visitor) : undefined;
  if (copy && copy.expires <= nowMs()) copy = undefined;
  const route = `${method} ${path}`;
  if (route === 'POST /v1/session') {
    if (copy) return ok(session(copy));
    if (full) throw new Refusal(503, 'demo_full');
    const id = visitor ?? randomUUID();
    copy = newCopy();
    copies.set(id, copy);
    return { ...ok(session(copy), 201), cookie: `cvr_visitor=${id}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000` };
  }
  if (!copy) throw new Refusal(401, visitor ? 'session_expired' : 'no_session');
  const here = copy;
  const { settings } = here;
  const callbacks = callbacksOf(here);

  switch (route) {
    case 'GET /v1/session': return ok(session(here));
    case 'PUT /v1/session/role':
      here.role = body.role as Schemas['Role'];
      here.revision++;
      return ok(session(here));
    case 'GET /v1/updates':
      return ok({ revision: here.revision, newCallbacks: callbacks.filter((c) => c.status === 'new').length, openEmergencies: callbacks.filter((c) => c.status === 'new' && c.reason === 'emergency').map((c) => c.id) });
    case 'GET /v1/schedule': {
      const date = query.get('date') ?? '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw invalid('date', 'must be a date');
      return ok({
        date, holiday: holidayOn(here, date),
        doctors: settings.doctors.map(({ doctor }) => ({
          doctor,
          hours: hoursOn(here, doctor.id, date).map(({ start, end }) => ({ start, end })),
          appointments: here.appointments.filter((a) => a.doctorId === doctor.id && a.status === 'booked' && a.startsAt.startsWith(date)).sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
        })).filter(({ doctor, appointments }) => doctor.active || appointments.length > 0),
      });
    }
    case 'GET /v1/availability': {
      const [doctorId, date] = [query.get('doctorId') ?? '', query.get('date') ?? ''];
      if (!doctorOf(here, doctorId).doctor.active) throw new Refusal(404, 'not_found');
      const slots = freeSlots(here, doctorId, date, query.get('ignoreAppointmentId') ?? undefined);
      const reasons = startTimes(here, doctorId, date).map((m) => whyNot(here, doctorId, at(date, m)));
      const reason: Reason = holidayOn(here, date) ? 'holiday' : date < today() ? 'past' : date > addDays(today(), 60) ? 'too_far' : reasons.length === 0 ? 'doctor_off' : reasons.includes('taken') ? 'taken' : 'past';
      return ok({ slots, reason: slots.length ? null : reason });
    }
    case 'POST /v1/appointments': {
      const doctorId = String(body.doctorId);
      const startsAt = instant(Date.parse(String(body.startsAt)));
      const name = text('patientName', body.patientName, 2, 80);
      const number = phone(body.patientPhone);
      mustBeFree(here, doctorId, startsAt);
      const made = keep(here, appointment(here, doctorId, startsAt, name, number, 'dashboard'));
      here.revision++;
      return ok(made, 201);
    }
    case 'GET /v1/calls': return ok({ calls: here.calls.slice(0, 100).map(({ call }) => call) });
    case 'GET /v1/callbacks': {
      const rank = (c: Schemas['Callback']) => (c.reason === 'emergency' && c.status !== 'done' ? 0 : { new: 1, called: 2, done: 3 }[c.status]);
      return ok({ callbacks: callbacks.sort((a, b) => rank(a) - rank(b) || b.createdAt.localeCompare(a.createdAt)) });
    }
    case 'GET /v1/follow-up': {
      const rank = (c: Schemas['Callback']) => (c.reason === 'emergency' && c.status !== 'done' ? 0 : { new: 1, called: 2, done: 3 }[c.status]);
      const sortedCallbacks: Schemas['FollowUpCallback'][] = [...callbacks]
        .sort((a, b) => rank(a) - rank(b) || b.createdAt.localeCompare(a.createdAt))
        .map((c) => ({ ...c, patientId: callbackPatientId(here, c) }));
      const sortedTasks = [...here.tasks]
        .sort((a, b) => Number(!!a.doneAt) - Number(!!b.doneAt) || (a.doneAt ? b.doneAt!.localeCompare(a.doneAt) : a.dueOn.localeCompare(b.dueOn)))
        .map((t) => taskNow(here, t));
      return ok({ callbacks: sortedCallbacks, tasks: sortedTasks });
    }
    case 'GET /v1/stats': {
      const counts = new Map<Schemas['CallbackReason'], number>();
      callbacks.forEach(({ reason }) => counts.set(reason, (counts.get(reason) ?? 0) + 1));
      return ok({ calls: here.calls.length, bookings: here.bookings, handovers: callbacks.length, handoverReasons: [...counts].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count), attendance: attendance(here) });
    }
    case 'GET /v1/settings': return ok(settings);
  }

  if (path.startsWith('/v1/patients')) return patients(here, method, path.slice('/v1/patients'.length), body);
  if (path.startsWith('/v1/account')) return account(here, method, path.slice('/v1/account'.length), body, patient);

  let match = /^\/v1\/appointments\/([^/]+)\/attendance$/.exec(path);
  if (match) {
    const found = here.appointments.find((a) => a.id === match![1]);
    if (!found) throw new Refusal(404, 'not_found');
    if (found.status === 'cancelled') throw new Refusal(409, 'appointment_cancelled');
    if (Date.parse(found.startsAt) > nowMs()) throw new Refusal(409, 'appointment_not_started');
    found.attendance = body.attendance as Appointment['attendance'];
    if (found.attendance === 'missed') addMissed(here, found, today());
    else here.tasks = here.tasks.filter((t) => t.appointmentId !== found.id || t.doneAt);
    here.revision++;
    return ok(found);
  }
  match = /^\/v1\/tasks\/([^/]+)(\/close)?$/.exec(path);
  if (match) {
    const found = here.tasks.find((t) => t.id === match![1]);
    if (!found) throw new Refusal(404, 'not_found');
    if (found.doneAt) throw new Refusal(409, 'task_closed');
    if (match[2]) Object.assign(found, { outcome: body.outcome, note: body.note, doneAt: instant(nowMs()) });
    else found.dueOn = dueDate(body.dueOn);
    here.revision++;
    return ok(taskNow(here, found));
  }
  match = /^\/v1\/appointments\/([^/]+)(\/cancel)?$/.exec(path);
  if (match && (method === 'PATCH' || match[2])) {
    const found = here.appointments.find((a) => a.id === match![1]);
    if (!found) throw new Refusal(404, 'not_found');
    const started = Date.parse(found.startsAt) <= nowMs();
    if (match[2]) {
      if (found.status === 'cancelled') return ok(found);
      if (started) throw new Refusal(409, 'appointment_in_past');
      found.status = 'cancelled';
    } else {
      if (found.status === 'cancelled') throw new Refusal(409, 'appointment_cancelled');
      const name = body.patientName === undefined ? found.patientName : text('patientName', body.patientName, 2, 80);
      const number = body.patientPhone === undefined ? found.patientPhone : phone(body.patientPhone);
      const doctorId = String(body.doctorId ?? found.doctorId);
      const startsAt = body.startsAt === undefined ? found.startsAt : instant(Date.parse(String(body.startsAt)));
      if (doctorId !== found.doctorId || startsAt !== found.startsAt) {
        if (started) throw new Refusal(409, 'appointment_in_past');
        mustBeFree(here, doctorId, startsAt, found.id);
        const moved = appointment(here, doctorId, startsAt, name, number, found.source);
        Object.assign(found, { ...moved, id: found.id, patientId: found.patientId, attendance: found.attendance });
      }
      if (name !== found.patientName || number !== found.patientPhone) {
        found.patientId = (known(here, name, number) ?? addPatient(here, name, number, 'dashboard')).id;
        here.tasks.filter((t) => t.appointmentId === found.id).forEach((t) => { t.patientId = found.patientId; });
      }
      Object.assign(found, { patientName: name, patientPhone: number });
    }
    here.revision++;
    return ok(found);
  }
  match = /^\/v1\/calls\/([^/]+)$/.exec(path);
  if (match && method === 'GET') {
    const found = here.calls.find(({ call }) => call.id === match![1]);
    if (!found) throw new Refusal(404, 'not_found');
    return ok(found);
  }
  match = /^\/v1\/callbacks\/([^/]+)$/.exec(path);
  if (match && method === 'PATCH') {
    const found = callbacks.find((c) => c.id === match![1]);
    if (!found) throw new Refusal(404, 'not_found');
    found.status = body.status as Schemas['CallbackStatus'];
    here.revision++;
    return ok(found);
  }

  if (path.startsWith('/v1/settings/') && method !== 'GET') {
    if (here.role !== 'manager') throw new Refusal(403, 'manager_only');
    changeSettings(here, method, path.slice('/v1/settings/'.length), body);
    setOpeningHours(settings);
    here.revision++;
    return ok(settings, method === 'POST' ? 201 : 200);
  }
  throw new Refusal(404, 'not_found');
}

function attendance(copy: Copy) {
  const past = copy.appointments.filter((a) => a.status === 'booked' && Date.parse(a.startsAt) <= nowMs());
  const number = (mark: Appointment['attendance']) => past.filter((a) => a.attendance === mark).length;
  return { attended: number('attended'), missed: number('missed'), notMarked: number(null) };
}

function patients(copy: Copy, method: string, path: string, body: Body): Answer {
  const taken = (name: string, number: string, except?: string) => {
    const twin = known(copy, name, number);
    if (twin && twin.id !== except) throw new Refusal(409, 'patient_exists', { patientId: twin.id });
  };
  if (path === '/search') {
    const digits = dialled(body.query);
    const words = plain(String(body.query)).split(/\s+/);
    const found = copy.patients.filter((p) => (/^\d+$/.test(digits) ? p.phone.includes(digits) : words.every((word) => plain(p.name).includes(word))))
      .map((p) => patientNow(copy, p)).filter((p) => !body.status || p.status === body.status)
      .sort((a, b) => (plain(a.name) < plain(b.name) ? -1 : 1));
    const from = (Number(body.page) - 1) * 50;
    return ok({ patients: found.slice(from, from + 50), total: found.length });
  }
  if (path === '') {
    const [name, number] = [text('name', body.name, 2, 80), phone(body.phone)];
    taken(name, number);
    copy.revision++;
    return ok(patientNow(copy, addPatient(copy, name, number, 'dashboard')), 201);
  }
  const [, id, part] = path.split('/');
  const found = copy.patients.find((p) => p.id === id);
  if (!found) throw new Refusal(404, 'not_found');
  if (method === 'GET') return ok(patientDetail(copy, found));
  if (method === 'DELETE' && !part) {
    if (copy.role !== 'manager') throw new Refusal(403, 'manager_only');
    if (copy.appointments.some((a) => a.patientId === found.id && a.status === 'booked' && Date.parse(a.startsAt) > nowMs())) {
      throw new Refusal(409, 'patient_has_appointments');
    }
    const gone = new Set(copy.appointments.filter((a) => a.patientId === found.id).map((a) => a.id));
    copy.appointments = copy.appointments.filter((a) => a.patientId !== found.id);
    copy.notes = copy.notes.filter((n) => n.patientId !== found.id);
    copy.tasks = copy.tasks.filter((t) => t.patientId !== found.id && (!t.appointmentId || !gone.has(t.appointmentId)));
    callbacksOf(copy).forEach((c) => {
      if (callbackPatientId(copy, c) === found.id) copy.callbackPatients.set(c.id, null);
    });
    copy.patients = copy.patients.filter((p) => p.id !== found.id);
    recomputeDuplicates(copy, found.phone);
    copy.revision++;
    return ok({ deleted: true });
  }
  if (part === 'merge' && method === 'POST') {
    if (copy.role !== 'manager') throw new Refusal(403, 'manager_only');
    const fromId = String(body.fromPatientId);
    if (fromId === found.id) throw invalid('fromPatientId', 'Cannot merge a patient into themselves');
    const from = copy.patients.find((p) => p.id === fromId);
    if (!from) throw new Refusal(404, 'not_found');
    copy.appointments.filter((a) => a.patientId === from.id).forEach((a) => {
      a.patientId = found.id;
      if (a.status === 'booked' && Date.parse(a.startsAt) > nowMs()) {
        a.patientName = found.name;
        a.patientPhone = found.phone;
      }
    });
    copy.notes.filter((n) => n.patientId === from.id).forEach((n) => { n.patientId = found.id; });
    copy.tasks.filter((t) => t.patientId === from.id).forEach((t) => { t.patientId = found.id; });
    callbacksOf(copy).forEach((c) => {
      if (callbackPatientId(copy, c) === from.id) copy.callbackPatients.set(c.id, found.id);
    });
    copy.patients = copy.patients.filter((p) => p.id !== from.id);
    recomputeDuplicates(copy, found.phone);
    if (from.phone !== found.phone) recomputeDuplicates(copy, from.phone);
    copy.revision++;
    return ok(patientNow(copy, found));
  }
  if (part === 'notes') {
    const note = { id: randomUUID(), text: text('text', body.text, 1, 500), role: copy.role, createdAt: instant(nowMs()) };
    copy.notes.push({ ...note, patientId: found.id });
    copy.revision++;
    return ok(note, 201);
  }
  if (part === 'tasks') {
    const made = newTask(copy, { patientId: found.id, appointmentId: null, missedAt: null, text: text('text', body.text, 1, 200), dueOn: dueDate(body.dueOn) });
    copy.revision++;
    return ok(taskNow(copy, made), 201);
  }
  if (part === 'appointments') {
    const startsAt = instant(Date.parse(String(body.startsAt)));
    mustBeFree(copy, String(body.doctorId), startsAt);
    copy.revision++;
    return ok(keep(copy, { ...appointment(copy, String(body.doctorId), startsAt, found.name, found.phone, 'dashboard'), patientId: found.id }), 201);
  }
  const name = body.name === undefined ? found.name : text('name', body.name, 2, 80);
  const number = body.phone === undefined ? found.phone : phone(body.phone);
  taken(name, number, found.id);
  Object.assign(found, { name, phone: number });
  patientDetail(copy, found).upcoming.forEach((a) => Object.assign(a, { patientName: name, patientPhone: number }));
  copy.revision++;
  return ok(patientNow(copy, found));
}

function account(copy: Copy, method: string, path: string, body: Body, patient: string | undefined): Answer {
  const become = (found: Copy['accounts'][number] | null, status = 200): Answer => ({
    ...ok({ account: found && { id: found.id, name: found.name, phone: found.phone } }, status),
    cookie: `cvr_patient=${found?.id ?? ''}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${found ? 2592000 : 0}`,
  });
  const here = copy.accounts.find(({ id }) => id === patient) ?? null;
  if (path === '' && method === 'GET') return ok({ account: here && { id: here.id, name: here.name, phone: here.phone } });
  if (path === '/logout') return become(null);
  if (path === '' || path === '/login') {
    const number = phone(body.phone);
    const found = copy.accounts.find((a) => a.phone === number);
    if (path === '') {
      if (found) throw new Refusal(409, 'account_exists');
      const made = { id: randomUUID(), name: text('name', body.name, 2, 80), phone: number, password: text('password', body.password, 8, 128), tries: 0 };
      copy.accounts.push(made);
      return become(made, 201);
    }
    if (found && found.tries >= 5) throw new Refusal(429, 'too_many_logins', { resetsAt: instant(nowMs() + 900_000) });
    if (!found || found.password !== body.password) {
      if (found) found.tries++;
      throw new Refusal(401, 'wrong_login');
    }
    found.tries = 0;
    return become(found);
  }
  if (!here) throw new Refusal(401, 'not_logged_in');
  const mine = copy.calls.filter(({ call }) => copy.callsOf.get(call.id) === here.id);
  const short = ({ call: { id, startedAt, state, result } }: Schemas['CallDetail']): Schemas['AccountCall'] => ({ id, startedAt, state, result });
  if (path === '/calls') return ok({ calls: mine.map(short) });
  const found = mine.find(({ call }) => call.id === path.slice('/calls/'.length));
  if (!found) throw new Refusal(404, 'not_found');
  return ok({ call: short(found), transcript: found.transcript });
}

function changeSettings(copy: Copy, method: string, path: string, body: Body) {
  const { settings } = copy;
  const rows = <T,>(key: string) => body[key] as T[];
  if (path === 'clinic') {
    const clinic = Object.fromEntries((['nameAr', 'nameEn', 'addressAr', 'addressEn'] as const).map((key) => [key, text(key, body[key])]));
    settings.clinic = { ...(clinic as Omit<Schemas['Clinic'], 'phone'>), phone: phone(body.phone) };
  } else if (path === 'holidays') {
    const holidays = rows<Schemas['Holiday']>('holidays').map((h, i) => ({ date: h.date, ...bilingual(`holidays.${i}.`, h) }));
    if (new Set(holidays.map((h) => h.date)).size < holidays.length) throw invalid('holidays', 'two with the same date');
    settings.holidays = holidays.sort((a, b) => a.date.localeCompare(b.date));
  } else if (path === 'prices') {
    settings.prices = rows<Schemas['Price']>('prices').map((p, i) => ({ ...bilingual(`prices.${i}.`, p), priceEgp: p.priceEgp }));
  } else if (path === 'insurers') {
    settings.insurers = rows<Schemas['Insurer']>('insurers').map((p, i) => bilingual(`insurers.${i}.`, p));
  } else if (path === 'doctors' && method === 'POST') {
    const { specialty, appointmentMinutes } = body as Schemas['Doctor'];
    settings.doctors.push({ doctor: { id: randomUUID(), nameAr: text('nameAr', body.nameAr, 2, 80), nameEn: text('nameEn', body.nameEn, 2, 80), specialty, appointmentMinutes, active: true }, hours: [] });
  } else {
    const [, id = '', hours] = path.split('/');
    const found = doctorOf(copy, id);
    if (hours) {
      found.hours = rows<Schemas['WeekdayRange']>('hours');
    } else {
      const booked = copy.appointments.some((a) => a.doctorId === id && a.status === 'booked' && Date.parse(a.startsAt) > nowMs());
      if (body.active === false && booked) throw new Refusal(409, 'doctor_has_appointments');
      Object.assign(found.doctor, body);
    }
  }
}

async function read(request: IncomingMessage): Promise<Body> {
  let raw = '';
  for await (const chunk of request) raw += chunk;
  return raw ? (JSON.parse(raw) as Body) : {};
}

export function startMock(port: number) {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://mock');
    let answer: Answer;
    try {
      answer = handle({
        method: request.method ?? 'GET', path: url.pathname, query: url.searchParams, body: await read(request),
        visitor: /cvr_visitor=([\w-]+)/.exec(request.headers.cookie ?? '')?.[1],
        patient: /cvr_patient=([\w-]+)/.exec(request.headers.cookie ?? '')?.[1],
      });
    } catch (error) {
      const refusal = error instanceof Refusal ? error : new Refusal(500, 'internal_error');
      if (!(error instanceof Refusal)) console.error(error);
      answer = ok({ error: { code: refusal.code, message: refusal.code, ...(refusal.details ? { details: refusal.details } : {}) } }, refusal.status);
    }
    if (silent && !url.pathname.startsWith('/__mock/')) return;
    response.writeHead(answer.status, { 'content-type': 'application/json; charset=utf-8', ...(answer.cookie ? { 'set-cookie': answer.cookie } : {}) });
    response.end(JSON.stringify(answer.body));
  });
  return new Promise<{ port: number; close: () => Promise<void> }>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      resolve({
        port: typeof address === 'object' && address ? address.port : port,
        close: () => new Promise((done) => { server.closeAllConnections(); server.close(() => done()); }),
      });
    });
  });
}

if (import.meta.main) {
  const { port } = await startMock(Number(process.env.PORT ?? 3199));
  console.log(`Mock API on http://localhost:${port}`);
}
