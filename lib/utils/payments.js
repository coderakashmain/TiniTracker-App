import { indiaToday, isValidDateOnly, isValidPaymentAmount } from '@/lib/utils/validation';

/** Totals are in rupees, so only rupee payments may be added up. */
export function isRupeePayment(payment) {
  return String(payment.currency || 'INR').trim().toUpperCase() === 'INR';
}

/** Returns why a payment can't be saved, or null when it is fine. */
export function paymentProblem({ amount, payment_date, currency, reference }) {
  if (!isValidPaymentAmount(amount) || Number(amount) > 99999999.99) {
    return 'Enter an amount between 0.01 and 9,99,99,999.99';
  }
  if (!isValidDateOnly(payment_date)) return 'Enter a valid payment date';
  if (payment_date > indiaToday()) return "Payment date can't be in the future";
  if (!isRupeePayment({ currency })) return 'Payments are recorded in rupees (INR) only';
  if (reference && String(reference).length > 100) return 'Reference must be 100 characters or less';
  return null;
}
