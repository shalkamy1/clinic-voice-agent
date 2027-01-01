import type { Appointment, Schedule } from '@/api/types';

/**
 * The afternoon of a Monday, as section 11 of docs/ARCHITECTURE.md fills a new clinic copy. The
 * start page draws it with the real schedule, because a copy is only made after a press.
 */
const DATE = '2026-12-28';

const doctor = (id: string, nameAr: string, nameEn: string, specialty: 'general' | 'orthodontics' | 'pediatric') => ({
  id,
  nameAr,
  nameEn,
  specialty,
  appointmentMinutes: specialty === 'pediatric' ? 20 : 30,
  active: true,
});
const mona = doctor('mona', 'د. منى السيد', 'Dr. Mona El-Sayed', 'general');
const karim = doctor('karim', 'د. كريم عادل', 'Dr. Karim Adel', 'orthodontics');
const sara = doctor('sara', 'د. سارة نبيل', 'Dr. Sara Nabil', 'pediatric');

const booked = (who: typeof mona, start: string, end: string, patientName: string, patientPhone: string): Appointment => ({
  patientId: '',
  id: `${who.id}-${start}`,
  doctorId: who.id,
  doctorNameAr: who.nameAr,
  doctorNameEn: who.nameEn,
  patientName,
  patientPhone,
  startsAt: `${DATE}T${start}:00+02:00`,
  endsAt: `${DATE}T${end}:00+02:00`,
  status: 'booked',
  attendance: null,
  source: 'seed',
});

export const exampleDay: Schedule = {
  date: DATE,
  holiday: null,
  doctors: [
    {
      doctor: mona,
      hours: [{ start: '17:00', end: '18:30' }],
      appointments: [booked(mona, '17:00', '17:30', 'محمود علي', '01000000003')],
    },
    {
      doctor: karim,
      hours: [{ start: '16:00', end: '18:30' }],
      appointments: [
        booked(karim, '16:30', '17:00', 'نورا إبراهيم', '01000000004'),
        booked(karim, '18:00', '18:30', 'يوسف خالد', '01000000005'),
      ],
    },
    { doctor: sara, hours: [], appointments: [] },
  ],
};

export const exampleSpecialties: Record<string, string> = {
  general: 'أسنان عام',
  orthodontics: 'تقويم الأسنان',
  pediatric: 'أسنان الأطفال',
};
