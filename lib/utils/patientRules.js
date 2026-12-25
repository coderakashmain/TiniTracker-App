/**
 * lib/utils/patientRules.js — what a patient record may contain.
 *
 * Used by the API to refuse wrong data and by the forms to limit their date
 * pickers, so both always agree. Every *Problem function returns a message for
 * the user, or null when the value is fine.
 */
import { addDaysToDateOnly, isValidDateOnly, todayDateOnly } from './dates.js';

const PREGNANCY_DAYS = 280;
// Longest a pregnancy can still be open after its due date (46 weeks in total).
const OVERDUE_DAYS = 42;
// Before 20 weeks it is not a delivery.
const EARLIEST_DELIVERY_DAYS = 140;

const niceDate = (value) => new Date(`${value}T00:00:00Z`).toLocaleDateString('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});

// ── Allowed date ranges ({ min, max } as YYYY-MM-DD) ─────────────────────────

export function eddRange() {
  const today = todayDateOnly();
  return { min: addDaysToDateOnly(today, -OVERDUE_DAYS), max: addDaysToDateOnly(today, PREGNANCY_DAYS) };
}

/** LMP and ultrasound dates: during a pregnancy that can still be open today. */
export function lmpRange() {
  const today = todayDateOnly();
  return { min: addDaysToDateOnly(today, -(PREGNANCY_DAYS + OVERDUE_DAYS)), max: today };
}

/** A child under 18, already born. */
export function childDobRange() {
  const today = todayDateOnly();
  return { min: addDaysToDateOnly(today, -18 * 365), max: today };
}

/** When a visit can have happened: during the pregnancy, or after the birth. */
export function visitRange(patient, stageType) {
  const today = todayDateOnly();
  const start = stageType === 'immunization'
    ? patient.child_dob
    // Two spare weeks, since the due date is only an estimate.
    : patient.edd && addDaysToDateOnly(patient.edd, -(PREGNANCY_DAYS + 14));
  const min = start && start < today ? start : (start ? today : addDaysToDateOnly(today, -365));
  const max = stageType === 'pregnancy' && patient.delivery_date ? patient.delivery_date : today;
  return { min: min > max ? max : min, max };
}

export function rescheduleRange(patient, stageType) {
  const today = todayDateOnly();
  if (stageType === 'pregnancy' && patient.edd) {
    const last = addDaysToDateOnly(patient.edd, OVERDUE_DAYS);
    const soonest = addDaysToDateOnly(today, OVERDUE_DAYS);
    return { min: today, max: last > soonest ? last : soonest };
  }
  return { min: today, max: addDaysToDateOnly(today, 2 * 365) };
}

export function deliveryRange(patient) {
  const today = todayDateOnly();
  let min = patient.edd
    ? addDaysToDateOnly(patient.edd, -EARLIEST_DELIVERY_DAYS)
    : addDaysToDateOnly(today, -PREGNANCY_DAYS);
  // An old delivery that already breaks this rule has a wrong due date, which is
  // closed by then. It must not stop the delivery itself from being corrected.
  if (patient.delivery_date && patient.delivery_date < min) min = childDobRange().min;
  return { min, max: today };
}

// ── Checks ───────────────────────────────────────────────────────────────────

export function dateProblem(label, value, { min, max }) {
  if (!isValidDateOnly(value)) return `${label} is not a valid date`;
  if (value > max && max === todayDateOnly()) return `${label} can't be in the future`;
  if (value < min || value > max) return `${label} must be between ${niceDate(min)} and ${niceDate(max)}`;
  return null;
}

export function deliveryDateProblem(value, patient) {
  const range = deliveryRange(patient);
  if (isValidDateOnly(value) && value <= range.max && value < range.min) {
    return patient.edd
      ? `With the due date ${niceDate(patient.edd)}, this delivery date is before 20 weeks of pregnancy. Check the delivery date and the due date.`
      : `Delivery date can't be before ${niceDate(range.min)}`;
  }
  return dateProblem('Delivery date', value, range);
}

export function nameProblem(value, label = 'Name', max = 150) {
  if (typeof value !== 'string' || !value.trim()) return `${label} is required`;
  if (!/\p{L}/u.test(value)) return `${label} must contain letters`;
  if (value.trim().length > max) return `${label} can't be longer than ${max} characters`;
  return null;
}

export function ageRange(patientType) {
  return patientType === 'immunization' ? { min: 0, max: 120 } : { min: 10, max: 65 };
}

export function ageProblem(value, patientType) {
  if (value === undefined || value === null || value === '') return 'Age is required';
  const age = typeof value === 'boolean' || Array.isArray(value) ? NaN : Number(value);
  const { min, max } = ageRange(patientType);
  if (!Number.isInteger(age) || age < min || age > max) return `Age must be a whole number from ${min} to ${max}`;
  return null;
}

export function textProblem(value, label, max) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return `${label} is not valid`;
  if (value.trim().length > max) return `${label} can't be longer than ${max} characters`;
  return null;
}

export function genderProblem(value) {
  if (value === undefined || value === null || value === '') return null;
  return ['male', 'female', 'other'].includes(value) ? null : 'Gender must be male, female or other';
}

export function deliveryModeProblem(value) {
  if (value === undefined || value === null || value === '') return null;
  return ['vaginal', 'assisted', 'c_section'].includes(value) ? null : 'Choose a delivery mode from the list';
}

/** Trimmed text, or null when nothing was typed. */
export const cleanText = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** The first problem in a list of check results, or null. */
export const firstProblem = (...problems) => problems.find(Boolean) || null;
