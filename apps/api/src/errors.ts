/** Every error code of the contract with its HTTP status. */
export const ERROR_STATUS = {
  validation_failed: 400,
  invalid_phone: 400,
  no_session: 401,
  session_expired: 401,
  wrong_login: 401,
  not_logged_in: 401,
  bad_service_key: 401,
  manager_only: 403,
  not_found: 404,
  clinic_not_found: 404,
  call_not_found: 404,
  slot_unavailable: 409,
  same_slot: 409,
  appointment_changed: 409,
  appointment_in_past: 409,
  appointment_cancelled: 409,
  appointment_not_started: 409,
  task_closed: 409,
  doctor_has_appointments: 409,
  patient_has_appointments: 409,
  patient_exists: 409,
  account_exists: 409,
  call_id_taken: 409,
  call_ended: 409,
  emergency_call: 409,
  confirm_needs_new_turn: 409,
  proposal_closed: 409,
  proposal_expired: 409,
  visitor_limit_reached: 429,
  daily_limit_reached: 429,
  too_many_searches: 429,
  too_many_logins: 429,
  internal_error: 500,
  demo_full: 503,
} as const;
export type ErrorCode = keyof typeof ERROR_STATUS;

const MESSAGES: Record<ErrorCode, string> = {
  validation_failed: 'The request is not valid',
  invalid_phone: 'Not an Egyptian mobile number',
  no_session: 'No valid visitor cookie',
  session_expired: 'This visitor has no live clinic copy',
  wrong_login: 'Wrong number or password',
  not_logged_in: 'No patient is logged in',
  bad_service_key: 'Missing or wrong service key',
  manager_only: 'Only the manager may change settings',
  not_found: 'Not found',
  clinic_not_found: 'No live clinic copy with this ID',
  call_not_found: 'No live call with this ID',
  slot_unavailable: 'This time is not free',
  same_slot: 'The appointment is already with this doctor at this time',
  appointment_changed: 'The appointment changed after it was read back',
  appointment_in_past: 'The appointment has already started',
  appointment_cancelled: 'The appointment is cancelled',
  appointment_not_started: 'The appointment has not started yet',
  task_closed: 'The task is already closed',
  doctor_has_appointments: 'The doctor has booked appointments in the future',
  patient_has_appointments: 'The patient has booked appointments in the future',
  patient_exists: 'A patient with this name and number is already there',
  account_exists: 'This number already has an account',
  call_id_taken: 'This call ID belongs to another clinic copy',
  call_ended: 'The call has ended',
  emergency_call: 'The call is an emergency, so nothing can be booked in it',
  confirm_needs_new_turn: 'Confirm needs a caller message after the read-back',
  proposal_closed: 'A newer proposal replaced this one',
  proposal_expired: 'The proposal is older than 5 minutes',
  visitor_limit_reached: 'This visitor used all their calls for today',
  daily_limit_reached: 'All calls for today are used',
  too_many_searches: 'Too many searches without a match in this call',
  too_many_logins: 'Too many wrong passwords',
  internal_error: 'Something went wrong',
  demo_full: 'Too many clinic copies are alive',
};

export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly details?: Record<string, unknown>,
  ) {
    super(MESSAGES[code]);
  }

  get status(): number {
    return ERROR_STATUS[this.code];
  }

  get body(): object {
    return {
      error: { code: this.code, message: this.message, ...(this.details && { details: this.details }) },
    };
  }
}

export interface FieldProblem {
  path: string;
  problem: string;
}

export function validationFailed(...fields: FieldProblem[]): ApiError {
  return new ApiError('validation_failed', { fields });
}
