import { Op } from 'sequelize';
import { Subscription, Patient, User } from '@/lib/db/models/index';
import { addDaysToDateOnly, todayDateOnly } from '@/lib/utils/dates';
import { PLAN_LIMITS, normalizePlanKey, planDisplayName } from '@/lib/utils/plans';

const DAY_MS = 86400000;

/** Plans start and end on Indian dates, also while it is still yesterday in UTC. */
export function todayStr() {
  return todayDateOnly();
}

/** Whole days from one YYYY-MM-DD date to another. */
export function daysBetween(from, to) {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

/** Add days to a plan's end date. A plan that already ended is extended from today. */
export function extendEndDate(endsAt, days) {
  const today = todayStr();
  return addDaysToDateOnly(endsAt > today ? endsAt : today, Number(days));
}

/** A plan is live through its end date, the same rule login uses. */
export function isPlanLive(sub) {
  return Boolean(sub && sub.is_active && sub.ends_at >= todayStr());
}

/** The one plan that describes a hospital now: the active one, otherwise the last to end. */
export function currentPlan(subscriptions = []) {
  const latest = (list) => list.reduce((best, s) => (!best || s.ends_at > best.ends_at ? s : best), null);
  return latest(subscriptions.filter((s) => s.is_active)) || latest(subscriptions);
}

/** True when switching this plan on would leave its hospital with two active plans. */
export async function hasOtherActivePlan(subscription) {
  const count = await Subscription.count({
    where: {
      hospital_id: subscription.hospital_id,
      is_active: true,
      id: { [Op.ne]: subscription.id },
    },
  });
  return count > 0;
}

/** True when the hospital has a plan that is live today. */
export async function hasLivePlan(hospitalId) {
  const count = await Subscription.count({
    where: { hospital_id: hospitalId, is_active: true, ends_at: { [Op.gte]: todayStr() } },
  });
  return count > 0;
}

/** What a hospital uses of its plan: active patients, and staff and doctors who can sign in. */
export async function planUsage(hospitalId, { transaction } = {}) {
  const [patients, staff] = await Promise.all([
    Patient.count({ where: { hospital_id: hospitalId, status: 'active' }, transaction }),
    User.count({
      where: { hospital_id: hospitalId, role: { [Op.ne]: 'admin' }, is_blocked: { [Op.not]: true } },
      transaction,
    }),
  ]);
  return { patients, staff };
}

/**
 * Why one more active patient ('patients') or staff account ('staff') does not fit
 * the hospital's plan, or null when it does. Whatever a hospital already has stays.
 * Call it with the hospital row locked, so two at once can't both take the last place.
 */
export async function planLimitProblem(hospitalId, what, { transaction } = {}) {
  const sub = await Subscription.findOne({
    where: { hospital_id: hospitalId, is_active: true },
    order: [['ends_at', 'DESC']],
    transaction,
  });
  const limit = sub && PLAN_LIMITS[normalizePlanKey(sub.plan)]?.[what];
  if (!limit || (await planUsage(hospitalId, { transaction }))[what] < limit) return null;
  const allows = what === 'patients' ? `${limit} active patients` : `${limit} staff and doctor accounts`;
  return `The ${planDisplayName(sub.plan)} plan allows ${allows} and this hospital has reached that. Please upgrade the plan to add more.`;
}
