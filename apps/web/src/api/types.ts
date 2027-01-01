import type { components, operations } from './schema';

type Schemas = components['schemas'];
type Ok<Op extends keyof operations> = operations[Op]['responses'] extends {
  200: { content: { 'application/json': infer Body } };
}
  ? Body
  : never;
type Body<Op extends keyof operations> = NonNullable<operations[Op]['requestBody']> extends {
  content: { 'application/json': infer Sent };
}
  ? Sent
  : never;

export type Session = Schemas['Session'];
export type Role = Schemas['Role'];
export type Doctor = Schemas['Doctor'];
export type Appointment = Schemas['Appointment'];
export type Slot = Schemas['Slot'];
export type TimeRange = Schemas['TimeRange'];
export type WeekdayRange = Schemas['WeekdayRange'];
export type Settings = Schemas['Settings'];
export type Clinic = Schemas['Clinic'];
export type Holiday = Schemas['Holiday'];
export type Price = Schemas['Price'];
export type Insurer = Schemas['Insurer'];
export type Callback = Schemas['Callback'];
export type FollowUpCallback = Schemas['FollowUpCallback'];
export type CallbackStatus = Schemas['CallbackStatus'];
export type CallbackReason = Schemas['CallbackReason'];
export type CallSummary = Schemas['CallSummary'];
export type Patient = Schemas['Patient'];
export type PatientStatus = Schemas['PatientStatus'];
export type PatientDetail = Schemas['PatientDetail'];
export type PatientNote = Schemas['PatientNote'];
export type Attendance = Schemas['Attendance'];
export type Task = Schemas['Task'];
export type TaskOutcome = Schemas['TaskOutcome'];
export type Account = Schemas['Account'];
export type AccountCall = Schemas['AccountCall'];
export type CallDetail = Schemas['CallDetail'];
export type UnavailableReason = Schemas['UnavailableReason'];
export type ErrorCode = Schemas['ErrorCode'];
export type ErrorDetails = NonNullable<Schemas['Error']['error']['details']>;

export type Updates = Ok<'getUpdates'>;
export type FollowUp = Ok<'getFollowUp'>;
export type Schedule = Ok<'getSchedule'>;
export type FreeTimes = Ok<'getFreeTimes'>;
export type Stats = Ok<'getStats'>;
export type NewAppointment = Body<'createAppointment'>;
export type AppointmentChange = Body<'updateAppointment'>;
export type NewDoctor = Body<'addDoctor'>;
export type DoctorChange = Body<'updateDoctor'>;
export type PatientPage = Ok<'searchPatients'>;
export type PatientSearch = Body<'searchPatients'>;
export type NewPatient = Body<'addPatient'>;
export type PatientChange = Body<'updatePatient'>;
export type PatientBooking = Body<'bookForPatient'>;
export type NewTask = Body<'addPatientTask'>;
export type TaskEnd = Body<'closeTask'>;
export type NewAccount = Body<'register'>;
export type LogIn = Body<'logIn'>;
export type AccountCallDetail = Ok<'getAccountCall'>;
