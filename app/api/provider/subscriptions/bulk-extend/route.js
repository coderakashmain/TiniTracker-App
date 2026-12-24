import { NextResponse } from 'next/server';
import { withProviderAuth } from '@/lib/middleware/withProviderAuth';
import { Subscription } from '@/lib/db/models/index';
import { extendEndDate, hasOtherActivePlan } from '@/lib/utils/subscriptions';

// POST /api/provider/subscriptions/bulk-extend — extend multiple subscriptions by N days
export async function POST(request) {
  const { admin, errorResponse } = await withProviderAuth(request);
  if (errorResponse) return errorResponse;

  try {
    const { subscription_ids, days } = await request.json();
    if (!Array.isArray(subscription_ids) || subscription_ids.length === 0 || !days || Number(days) <= 0) {
      return NextResponse.json({ error: 'subscription_ids array and positive number of days required' }, { status: 400 });
    }

    const numDays = Number(days);
    const subscriptions = await Subscription.findAll({
      where: { id: subscription_ids },
    });

    let updatedCount = 0;
    let skippedCount = 0;

    for (const sub of subscriptions) {
      // Leave old plans alone when the hospital has moved to another one.
      if (!sub.is_active && await hasOtherActivePlan(sub)) {
        skippedCount++;
        continue;
      }

      await sub.update({
        ends_at: extendEndDate(sub.ends_at, numDays),
        is_active: true,
      });
      updatedCount++;
    }

    return NextResponse.json({
      message: `Extended ${updatedCount} subscription(s) by ${numDays} days.${skippedCount ? ` Skipped ${skippedCount} old plan(s) already replaced by a newer one.` : ''}`,
      updated_count: updatedCount,
      skipped_count: skippedCount,
    });
  } catch (err) {
    console.error('Bulk extend error:', err);
    return NextResponse.json({ error: 'Failed to bulk extend subscriptions' }, { status: 500 });
  }
}
