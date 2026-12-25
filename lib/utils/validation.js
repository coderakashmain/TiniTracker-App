/**
 * lib/utils/validation.js — Central input validation and error-handling helpers.
 *
 * Import from route handlers to get consistent, safe error responses that never
 * leak raw SQL, table names, or Sequelize internals to the client.
 */
import { NextResponse } from 'next/server';
import { isValidDateOnly } from './dates.js';
import { nameProblem } from './patientRules.js';
import { evaluatePassword } from '../passwordStrength.js';

export { isValidDateOnly };

// ── ID helpers ────────────────────────────────────────────────────────────────

/**
 * Returns true if `id` is a positive integer (number or numeric string).
 */
export function isValidId(id) {
  const n = Number(id);
  return Number.isInteger(n) && n > 0;
}

/**
 * Parses `id` and returns a positive integer, or null if invalid.
 */
export function parsePositiveId(id) {
  const n = Number(id);
  return Number.isInteger(n) && n > 0 ? n : null;
}

// ── Date helpers ──────────────────────────────────────────────────────────────

/** Today's date in India as YYYY-MM-DD, which is ahead of UTC until 5:30 am. */
export function indiaToday() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

/** Returns why a plan can't run between these dates, or null when it can. */
export function planDatesProblem(startsAt, endsAt) {
  if (!isValidDateOnly(startsAt) || !isValidDateOnly(endsAt)) return 'Enter valid start and end dates';
  if (endsAt < startsAt) return "End date can't be before the start date";
  return null;
}

// ── Domain helpers ────────────────────────────────────────────────────────────

const VALID_PATIENT_TYPES = new Set(['pregnant', 'immunization', 'both']);
const VALID_PAYMENT_METHODS = new Set(['UPI', 'Cash', 'Bank Transfer', 'Cheque', 'Card', 'Net Banking', 'Other']);

/**
 * Returns true if `type` is a valid patient type.
 */
export function isValidPatientType(type) {
  return typeof type === 'string' && VALID_PATIENT_TYPES.has(type);
}

/**
 * Returns true if `amount` is a finite positive number.
 * Accepts both numbers and numeric strings.
 */
export function isValidPaymentAmount(amount) {
  const n = Number(amount);
  return Number.isFinite(n) && n > 0;
}

/**
 * Returns true if `method` is in the allowed payment methods list.
 * Pass `null` / `undefined` to skip validation (optional field).
 */
export function isValidPaymentMethod(method) {
  if (method == null) return true;
  return typeof method === 'string' && VALID_PAYMENT_METHODS.has(method);
}

// ── Account and hospital helpers ──────────────────────────────────────────────

/** Returns why this email can't be used, or null when it can. */
export function emailProblem(email) {
  if (typeof email !== 'string' || !email.trim()) return 'Email is required';
  if (email.trim().length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return 'Enter a valid email address';
  return null;
}

/** Returns why this hospital phone can't be used, or null. Empty is allowed. */
export function hospitalPhoneProblem(phone) {
  if (phone === undefined || phone === null || phone === '') return null;
  const digits = String(phone).replace(/\D/g, '').length;
  if (typeof phone !== 'string' || phone.length > 20 || !/^[+\d][\d\s()/-]*$/.test(phone.trim()) || digits < 6 || digits > 15) {
    return 'Enter a valid phone number';
  }
  return null;
}

/** Checks the hospital details that are being changed. Returns a message or null. */
export function hospitalDetailsProblem(updates, hospital = {}) {
  if (updates.name !== undefined && updates.name !== hospital.name) {
    const problem = nameProblem(updates.name, 'Hospital name', 255);
    if (problem) return problem;
  }
  if (updates.phone !== undefined && updates.phone !== hospital.phone) return hospitalPhoneProblem(updates.phone);
  return null;
}

/** Returns why a staff password is too weak, with the same rule as the forms, or null. */
export function passwordProblem(password) {
  if (typeof password !== 'string' || !password) return 'Password is required';
  const check = evaluatePassword(password);
  if (check.isValid) return null;
  return `Password is not strong enough. Missing: ${check.missing.map((m) => m.shortLabel).join(', ')}`;
}

// ── Pagination helper ─────────────────────────────────────────────────────────

/**
 * Parse and clamp pagination query parameters from a URLSearchParams instance.
 *
 * @param {URLSearchParams} searchParams
 * @param {number} [defaultLimit=20]  — rows per page when not specified
 * @param {number} [maxLimit=100]     — hard upper cap; prevents unbounded queries
 * @returns {{ page: number, limit: number, offset: number }}
 */
export function parsePagination(searchParams, defaultLimit = 20, maxLimit = 100) {
  let page  = parseInt(searchParams.get('page')  || '1', 10);
  let limit = parseInt(searchParams.get('limit') || String(defaultLimit), 10);

  if (!Number.isFinite(page)  || page  < 1) page  = 1;
  if (!Number.isFinite(limit) || limit < 1) limit = defaultLimit;
  if (limit > maxLimit)                     limit = maxLimit;

  return { page, limit, offset: (page - 1) * limit };
}

// ── Centralised API error handler ─────────────────────────────────────────────

/**
 * Convert any caught error into a safe JSON HTTP response.
 *
 * Rules:
 *  • SequelizeValidationError     → 400 with clean field messages (no SQL)
 *  • SequelizeUniqueConstraintError → 409 with field-specific duplicate message
 *  • SequelizeForeignKeyConstraintError → 400 without schema details
 *  • errors with a `.status` property (thrown manually) → that status code
 *  • everything else → 500 with `fallbackMessage`; full error logged server-side
 *
 * @param {unknown} err             — the caught error
 * @param {string}  fallbackMessage — human-readable message for unexpected errors
 * @param {string}  [logPrefix]     — optional prefix for server-side console.error
 * @returns {NextResponse}
 */
export function handleApiError(err, fallbackMessage = 'An unexpected error occurred', logPrefix = '') {
  // Manually thrown errors with an explicit HTTP status
  if (err && typeof err.status === 'number') {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }

  const name = err?.name || '';

  if (name === 'SequelizeValidationError') {
    // Collect field-level messages without exposing raw SQL
    const messages = (err.errors || []).map(e => `${e.path}: ${e.message}`);
    return NextResponse.json(
      { error: 'Validation failed', details: messages },
      { status: 400 }
    );
  }

  if (name === 'SequelizeUniqueConstraintError') {
    const field = err.errors?.[0]?.path || 'field';
    return NextResponse.json(
      { error: `A record with this ${field} already exists` },
      { status: 409 }
    );
  }

  if (name === 'SequelizeForeignKeyConstraintError') {
    return NextResponse.json(
      { error: 'Referenced record does not exist or cannot be deleted because other records depend on it' },
      { status: 400 }
    );
  }

  if (name === 'SequelizeDatabaseError' || name?.startsWith('Sequelize')) {
    // Log the full details server-side but do NOT send raw SQL to the client
    console.error(`${logPrefix} DB error:`, err.message);
    return NextResponse.json({ error: fallbackMessage }, { status: 500 });
  }

  console.error(`${logPrefix}`, err);
  return NextResponse.json({ error: fallbackMessage }, { status: 500 });
}

