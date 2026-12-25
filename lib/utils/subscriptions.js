import { Op } from 'sequelize';
import { Subscription } from '@/lib/db/models/index';

const DAY_MS = 86400000;

export function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

/** Whole days from one YYYY-MM-DD date to another. */
export function daysBetween(from, to) {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

/** Add days to a plan's end date. A plan that already ended is extended from today. */
export function extendEndDate(endsAt, days) {
  const today = todayStr();
  const end = new Date(endsAt > today ? endsAt : today);
  end.setUTCDate(end.getUTCDate() + Number(days));
  return end.toISOString().slice(0, 10);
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
