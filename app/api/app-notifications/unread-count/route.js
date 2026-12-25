import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/middleware/withAuth';
import { countUnread } from '@/lib/services/appNotif.service';

// GET /api/app-notifications/unread-count
export async function GET(request) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  try {
    return NextResponse.json({ count: await countUnread(user) });
  } catch (err) {
    console.error('AppNotif unread count error:', err);
    return NextResponse.json({ error: 'Failed to count unread' }, { status: 500 });
  }
}
