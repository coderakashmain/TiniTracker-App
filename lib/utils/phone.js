/** What to tell somebody who typed a number that can't be a WhatsApp number. */
export const WHATSAPP_NUMBER_HINT = 'Enter a valid 10-digit WhatsApp number. It starts with 6, 7, 8 or 9.';

/** The 10 digits without a leading +91, 0091, 91 or 0, or null when it is not 10 digits. */
function indianDigits(value) {
  return String(value ?? '').replace(/\D/g, '').match(/^(?:0091|091|91|0)?(\d{10})$/)?.[1] ?? null;
}

/**
 * Normalize a WhatsApp number to the canonical +91XXXXXXXXXX format.
 * Returns null when the input is not an Indian mobile number.
 */
export function normalizeWhatsappNumber(value) {
  const digits = indianDigits(value);
  return digits && /^[6-9]/.test(digits) ? `+91${digits}` : null;
}

/**
 * What to keep in a 10-digit phone field while somebody types or pastes: a pasted
 * number loses its country code, anything after 10 digits is not taken.
 */
export function typedPhoneDigits(value) {
  return indianDigits(value) ?? value.replace(/\D/g, '').slice(0, 10);
}

/**
 * A hospital's own phone, which may be a landline or in another country. Indian
 * numbers get +91; a number with another country code stays as it is.
 */
export function normalizeHospitalPhone(value) {
  const text = String(value ?? '').trim();
  if (/^(\+|00)(?!91)/.test(text)) return text;
  const digits = indianDigits(text);
  return digits ? `+91${digits}` : text;
}

/** A hospital phone for the settings form: Indian numbers without the +91. */
export function hospitalPhoneForForm(value) {
  return String(value ?? '').match(/^\+?91(\d{10})$/)?.[1] ?? (value || '');
}
