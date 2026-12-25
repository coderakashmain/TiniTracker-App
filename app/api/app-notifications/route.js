import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/middleware/withAuth';
import { listNotifs } from '@/lib/services/appNotif.service';

// ── GET /api/app-notifications — the last 40 notifications this person may see
export async function GET(request) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  try {
    return NextResponse.json({ notifications: await listNotifs(user, 40) });
  } catch (err) {
    console.error('AppNotif list error:', err);
    return NextResponse.json({ error: 'Failed to fetch notifications' }, { status: 500 });
  }
}
