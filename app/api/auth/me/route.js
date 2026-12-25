import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/middleware/withAuth';
import { Subscription } from '@/lib/db/models/index';
import { sessionUser } from '@/lib/services/sessionUser.service';
import { daysBetween, todayStr } from '@/lib/utils/subscriptions';

export async function GET(request) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  let subscription = null;
  if (user.hospital_id) {
    try {
      const activeSub = await Subscription.findOne({
        where: {
          hospital_id: user.hospital_id,
          is_active: true,
        },
        order: [['ends_at', 'DESC']],
      });
      if (activeSub) {
        const daysRemaining = Math.max(0, daysBetween(todayStr(), activeSub.ends_at));

        subscription = {
          id: activeSub.id,
          plan: activeSub.plan,
          is_active: activeSub.is_active,
          starts_at: activeSub.starts_at,
          ends_at: activeSub.ends_at,
          is_trial: activeSub.plan === 'free_trial',
          days_remaining: daysRemaining,
        };
      }
    } catch (e) {
      console.error('Error fetching subscription in /auth/me:', e);
    }
  }

  return NextResponse.json({
    user: { ...(await sessionUser(user)), subscription },
  });
}

