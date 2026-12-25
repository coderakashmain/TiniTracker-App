/** Today's date (YYYY-MM-DD), or that of `at`, on the wall clock of the given timezone. */
export function todayDateOnly(timeZone = 'Asia/Kolkata', at = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(at));
}

/** True when `value` is a real calendar date written as YYYY-MM-DD. */
export function isValidDateOnly(value) {
  if (!value || typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
}

/** First and last moment of a YYYY-MM-DD day in India, for filtering timestamps. */
export const dayStart = (value) => new Date(`${value}T00:00:00.000+05:30`);
export const dayEnd = (value) => new Date(`${value}T23:59:59.999+05:30`);

/** Add days to a YYYY-MM-DD date and return a YYYY-MM-DD string. */
export function addDaysToDateOnly(value, days) {
  const d = new Date(`${value}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
