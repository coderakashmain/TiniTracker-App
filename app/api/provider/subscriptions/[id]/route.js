import { NextResponse } from 'next/server';
import { withProviderAuth } from '@/lib/middleware/withProviderAuth';
import { Subscription, Hospital } from '@/lib/db/models/index';
import { normalizePlanKey, normalizeBillingCycle, PLAN_KEYS } from '@/lib/utils/plans';
import { planDatesProblem } from '@/lib/utils/validation';
import { extendEndDate, hasOtherActivePlan } from '@/lib/utils/subscriptions';

// PATCH /api/provider/subscriptions/[id] — modify subscription
export async function PATCH(request, { params }) {
  const { admin, errorResponse } = await withProviderAuth(request);
  if (errorResponse) return errorResponse;

  try {
    const { id } = await params;
    const subscription = await Subscription.findByPk(id, { include: [Hospital] });
    if (!subscription) {
      return NextResponse.json({ error: 'Subscription not found' }, { status: 404 });
    }

    const body = await request.json();
    const { plan, billing_cycle, starts_at, ends_at, is_active, notes, add_days } = body;

    if (plan !== undefined && !PLAN_KEYS.includes(plan)) {
      return NextResponse.json({ error: `Invalid plan. Use: ${PLAN_KEYS.join(', ')}` }, { status: 400 });
    }

    const updates = {};
    if (plan !== undefined) updates.plan = normalizePlanKey(plan);
    if (billing_cycle !== undefined) updates.billing_cycle = normalizeBillingCycle(billing_cycle);
    if (starts_at !== undefined) updates.starts_at = starts_at;
    if (is_active !== undefined) updates.is_active = Boolean(is_active);
    if (notes !== undefined) updates.notes = notes;

    if (ends_at !== undefined) {
      updates.ends_at = ends_at;
    } else if (add_days !== undefined && Number(add_days) > 0) {
      updates.ends_at = extendEndDate(subscription.ends_at, add_days);
      updates.is_active = true;
    }

    if (updates.starts_at !== undefined || updates.ends_at !== undefined) {
      const problem = planDatesProblem(
        updates.starts_at ?? subscription.starts_at,
        updates.ends_at ?? subscription.ends_at
      );
      if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    }

    // Switching an old plan back on must not leave the hospital with two active plans.
    if (updates.is_active && !subscription.is_active && await hasOtherActivePlan(subscription)) {
      return NextResponse.json({
        error: 'This hospital already has a newer active plan. Change that one instead.',
      }, { status: 409 });
    }

    await subscription.update(updates);

    return NextResponse.json({
      message: 'Subscription updated successfully',
      subscription,
    });
  } catch (err) {
    console.error('Update subscription error:', err);
    return NextResponse.json({ error: 'Failed to update subscription' }, { status: 500 });
  }
}

// DELETE /api/provider/subscriptions/[id] — delete subscription
export async function DELETE(request, { params }) {
  const { admin, errorResponse } = await withProviderAuth(request);
  if (errorResponse) return errorResponse;

  try {
    const { id } = await params;
    const subscription = await Subscription.findByPk(id);
    if (!subscription) {
      return NextResponse.json({ error: 'Subscription not found' }, { status: 404 });
    }

    await subscription.destroy();
    return NextResponse.json({ message: 'Subscription record deleted' });
  } catch (err) {
    console.error('Delete subscription error:', err);
    return NextResponse.json({ error: 'Failed to delete subscription' }, { status: 500 });
  }
}
