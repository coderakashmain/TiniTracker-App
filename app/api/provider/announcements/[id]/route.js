import { NextResponse } from 'next/server';
import { withProviderAuth } from '@/lib/middleware/withProviderAuth';
import { Announcement, sequelize } from '@/lib/db/models/index';
import { deliverAnnouncement, removeCopies, updateCopies } from '@/lib/services/announcement.service';
import { handleApiError } from '@/lib/utils/validation';
import { announcementTextProblem, PRIORITIES } from '@/lib/utils/announcements';

// DELETE /api/provider/announcements/[id]
export async function DELETE(request, { params }) {
  const { admin, errorResponse } = await withProviderAuth(request);
  if (errorResponse) return errorResponse;

  try {
    const { id } = await params;
    const announcement = await Announcement.findByPk(id);
    if (!announcement) {
      return NextResponse.json({ error: 'Announcement not found' }, { status: 404 });
    }

    // Remove the copies already sent to hospitals along with it.
    await sequelize.transaction(async (t) => {
      await removeCopies(announcement, t);
      await announcement.destroy({ transaction: t });
    });
    return NextResponse.json({ message: 'Announcement deleted successfully' });
  } catch (error) {
    return handleApiError(error, 'Failed to delete announcement', '[DELETE /provider/announcements/[id]]');
  }
}

// PATCH /api/provider/announcements/[id] — toggle pin or update
export async function PATCH(request, { params }) {
  const { admin, errorResponse } = await withProviderAuth(request);
  if (errorResponse) return errorResponse;

  try {
    const { id } = await params;
    const announcement = await Announcement.findByPk(id);
    if (!announcement) {
      return NextResponse.json({ error: 'Announcement not found' }, { status: 404 });
    }

    const body = await request.json();
    if (body.title !== undefined) announcement.title = String(body.title ?? '').trim();
    if (body.message !== undefined) announcement.message = String(body.message ?? '').trim();
    if (body.priority !== undefined) announcement.priority = body.priority;
    if (body.is_pinned !== undefined) announcement.is_pinned = Boolean(body.is_pinned);

    if (!announcement.title || !announcement.message) {
      return NextResponse.json({ error: 'Announcement title and message are required' }, { status: 400 });
    }
    if (!PRIORITIES.includes(announcement.priority)) {
      return NextResponse.json({ error: 'priority must be info, warning, or urgent' }, { status: 400 });
    }
    const problem = announcementTextProblem(announcement.title, announcement.message);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    const newlyPinned = announcement.is_pinned && announcement.changed('is_pinned');
    await sequelize.transaction(async (t) => {
      await announcement.save({ transaction: t });
      await updateCopies(announcement, t);
      // Hospitals that joined after it was sent get it now.
      if (newlyPinned) await deliverAnnouncement(announcement, t);
    });
    return NextResponse.json({ message: 'Announcement updated successfully', announcement });
  } catch (error) {
    return handleApiError(error, 'Failed to update announcement', '[PATCH /provider/announcements/[id]]');
  }
}
