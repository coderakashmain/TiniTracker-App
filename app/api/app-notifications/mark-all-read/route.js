import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/middleware/withAuth';
import { markAllRead } from '@/lib/services/appNotif.service';

// PATCH /api/app-notifications/mark-all-read
export async function PATCH(request) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  try {
    await markAllRead(user);
    return NextResponse.json({ message: 'All marked as read' });
  } catch (err) {
    console.error('AppNotif mark all read error:', err);
    return NextResponse.json({ error: 'Failed to mark as read' }, { status: 500 });
  }
}
