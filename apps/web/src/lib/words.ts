import type { ApiError } from '@/api/client';
import type { Appointment, CallbackReason, CallbackStatus, CallSummary, PatientStatus, Role, TaskOutcome, UnavailableReason } from '@/api/types';
import { addDays, dateOf, timeOf, toMinutes, weekdayOf } from './time';

/** The clinic week starts on Saturday. */
export const WEEK = [6, 0, 1, 2, 3, 4, 5];
export const WEEKDAYS = ['الحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];
const MONTHS = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر',
];

export const dayLabel = (date: string) =>
  `${WEEKDAYS[weekdayOf(date)]} ${Number(date.slice(8))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;

/** `17:30` or minutes of the day become `5:30 م`. */
export function clock(time: string | number): string {
  const minutes = typeof time === 'number' ? time : toMinutes(time);
  const hour = Math.floor(minutes / 60) % 24;
  return `${hour % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${hour < 12 ? 'ص' : 'م'}`;
}

export const instantLabel = (instant: string) => `${dayLabel(dateOf(instant))}، ${clock(timeOf(instant))}`;

interface Forms {
  zero?: string;
  one: string;
  two: string;
  /** 3 to 10 */
  few: string;
  /** 11 and up, and 100, 101 and so on */
  many: string;
}

export function count(n: number, forms: Forms): string {
  if (n === 0 && forms.zero) return forms.zero;
  if (n === 1) return forms.one;
  if (n === 2) return forms.two;
  return `${n} ${n % 100 >= 3 && n % 100 <= 10 ? forms.few : forms.many}`;
}

const minutesWord: Forms = { one: 'دقيقة', two: 'دقيقتين', few: 'دقايق', many: 'دقيقة' };
const hoursWord: Forms = { one: 'ساعة', two: 'ساعتين', few: 'ساعات', many: 'ساعة' };
export const appointmentsWord: Forms = {
  zero: 'مفيش مواعيد',
  one: 'ميعاد واحد',
  two: 'ميعادين',
  few: 'مواعيد',
  many: 'ميعاد',
};

export const patientsWord: Forms = { zero: 'مفيش مرضى', one: 'مريض واحد', two: 'مريضين', few: 'مرضى', many: 'مريض' };

export function ago(instant: string, nowMs: number): string {
  const minutes = Math.floor((nowMs - Date.parse(instant)) / 60_000);
  if (minutes < 1) return 'دلوقتي';
  if (minutes < 60) return `من ${count(minutes, minutesWord)}`;
  return `من ${count(Math.floor(minutes / 60), hoursWord)}`;
}

export const duration = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} دقيقة`;

export const reasonWords: Record<CallbackReason, string> = {
  caller_asked: 'طلب يكلم حد من العيادة',
  angry: 'المتصل متضايق',
  emergency: 'احتمال طوارئ',
  not_understood: 'الكلام مكانش مفهوم',
  unanswered_question: 'سؤال إجابته مش في الإعدادات',
  other: 'سبب تاني',
};

export const callbackStatusWords: Record<CallbackStatus, string> = {
  new: 'جديد',
  called: 'كلمناه',
  done: 'خلص',
};

export const patientStatusWords: Record<PatientStatus, string> = {
  needs_follow_up: 'محتاج متابعة',
  booked: 'عنده ميعاد',
  missed: 'ماجاش',
  attended: 'حضر',
  new: 'جديد',
};

export const attendanceWords = { attended: 'حضر', missed: 'ماجاش', none: 'لسه متعلّمش' };

/** Did the patient come? Nothing before the start time and nothing about a cancelled appointment. */
export function attendanceWord({ status, startsAt, attendance }: Appointment, nowMs: number): string | null {
  return status === 'booked' && Date.parse(startsAt) <= nowMs ? attendanceWords[attendance ?? 'none'] : null;
}

export const outcomeWords: Record<TaskOutcome, string> = {
  reached: 'كلمناه',
  no_answer: 'مردش',
  booked_again: 'حجز تاني',
  not_interested: 'مش عايز يكمّل',
};

export function dueWords(date: string, today: string): string {
  if (date === today) return 'النهارده';
  if (date === addDays(today, 1)) return 'بكرة';
  return date < today ? `متأخرة من ${dayLabel(date)}` : dayLabel(date);
}

export const roleWords: Record<Role, string> = { manager: 'مدير', receptionist: 'موظف استقبال' };

/** How the patient came into the list. The day follows. */
export const sourceWords: Record<Appointment['source'], string> = {
  ai: 'اتسجل من مكالمة',
  dashboard: 'اتسجل باليد',
  seed: 'من البيانات التجريبية',
};

const resultWords: Record<NonNullable<CallSummary['result']>, string> = {
  booked: 'اتحجز ميعاد',
  rescheduled: 'اتنقل ميعاد',
  cancelled: 'اتلغى ميعاد',
  answered: 'سأل واترد عليه',
  handed_over: 'مستني مكالمة',
  emergency: 'احتمال طوارئ',
  abandoned: 'قفل قبل ما يخلص',
  failed: 'حصل عطل',
};

export function callOutcome(call: Pick<CallSummary, 'state' | 'result'>): string {
  if (call.state === 'in_progress') return 'شغالة دلوقتي';
  if (call.state === 'lost' || !call.result) return 'اتقطعت من غير نهاية';
  return resultWords[call.result];
}

export const unavailableWords: Record<UnavailableReason, string> = {
  past: 'الوقت ده عدّى.',
  too_far: 'الحجز متاح لحد 60 يوم من النهارده.',
  holiday: 'العيادة إجازة في اليوم ده.',
  doctor_off: 'مفيش شغل للدكتور في اليوم ده.',
  outside_hours: 'الوقت ده بره مواعيد الشغل.',
  not_a_start_time: 'الوقت ده مش بداية ميعاد عند الدكتور.',
  taken: 'الوقت ده اتحجز.',
};

/** No answer came to a save, so nobody knows whether it was saved. */
export const unsureWords = {
  appointment: 'مفيش رد من السيرفر، ويمكن اللي طلبته اتحفظ. بص على المواعيد قبل ما تجرّب تاني.',
  task: 'مفيش رد من السيرفر، ويمكن المهمة اتحفظت. بص على صفحة المريض قبل ما تجرّب تاني.',
  settings: 'مفيش رد من السيرفر، ويمكن التعديل اتحفظ. استنى الاتصال يرجع وراجع المحفوظ قبل ما تجرّب تاني.',
};

/** What happened and what to do next, for each error a person can meet on the site. */
export function errorWords(error: ApiError): string {
  switch (error.code) {
    case 'network':
      return 'مفيش رد من السيرفر. جرّب تاني بعد شوية.';
    case 'invalid_phone':
      return 'الرقم لازم يكون موبايل مصري من 11 رقم، زي 01000000001.';
    case 'slot_unavailable':
      return `${unavailableWords[error.details.reason ?? 'taken']} اختار وقت تاني.`;
    case 'appointment_in_past':
      return 'الميعاد بدأ خلاص، فمينفعش يتنقل أو يتلغي.';
    case 'appointment_cancelled':
      return 'الميعاد ده اتلغى قبل كده. اقفل الورقة واحجز ميعاد جديد.';
    case 'appointment_not_started':
      return 'الميعاد لسه مبدأش. علّم عليه بعد وقته.';
    case 'task_closed':
      return 'المهمة دي اتقفلت قبل كده. اقفل الورقة وبص على صفحة المريض.';
    case 'doctor_has_appointments':
      return 'لسه فيه مواعيد جاية للدكتور. انقلها أو الغيها الأول، وبعدها وقّف الحجز.';
    case 'patient_has_appointments':
      return 'مينفعش تمسح المريض ده عشان عنده مواعيد جاية. الغيها الأول وبعدين امسحه.';
    case 'patient_exists':
      return 'في مريض متسجل بنفس الاسم والرقم.';
    case 'account_exists':
      return 'الرقم ده عليه حساب. سجّل دخول، أو اكتب رقم تاني.';
    case 'wrong_login':
      return 'الرقم أو الباسورد غلط.';
    case 'too_many_logins':
      return `الباسورد اتكتب غلط كتير. جرّب تاني ${error.details.resetsAt ? instantLabel(error.details.resetsAt) : 'بعد ربع ساعة'}.`;
    case 'not_logged_in':
      return 'سجّل دخول الأول.';
    case 'manager_only':
      return 'التعديل هنا للمدير بس. غيّر الدور من فوق.';
    case 'not_found':
      return 'الحاجة دي مش موجودة دلوقتي. حدّث الصفحة وشوف تاني.';
    case 'demo_full':
      return 'كل النسخ مشغولة دلوقتي. جرّب تاني بعد شوية.';
    case 'no_session':
    case 'session_expired':
      return 'النسخة بتاعتك خلصت. افتح نسخة جديدة من صفحة البداية.';
    case 'validation_failed':
      return 'في بيانات ناقصة أو مكتوبة غلط. راجعها واحفظ تاني.';
    default:
      return 'حصل عطل عندنا. جرّب تاني بعد شوية.';
  }
}
