import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/middleware/withAuth';
import { markRead } from '@/lib/services/appNotif.service';

// PATCH /api/app-notifications/[id]/read — mark one notification as read
export async function PATCH(request, { params }) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  try {
    const { id } = await params;
    await markRead(user, id);
    return NextResponse.json({ message: 'Marked as read' });
  } catch (err) {
    console.error('AppNotif mark read error:', err);
    return NextResponse.json({ error: 'Failed to mark as read' }, { status: 500 });
  }
}
