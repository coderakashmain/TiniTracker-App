import { NextResponse } from 'next/server';
import { withProviderAuth } from '@/lib/middleware/withProviderAuth';
import { Announcement, AppNotification, sequelize } from '@/lib/db/models/index';
import { handleApiError } from '@/lib/utils/validation';
import { announcementTextProblem } from '@/lib/utils/announcements';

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
      await AppNotification.destroy({
        where: {
          event_type: 'platform_announcement',
          'meta.announcement_id': announcement.id,
        },
        transaction: t,
      });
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
    const allowed = ['is_pinned', 'title', 'message', 'priority'];
    for (const key of allowed) {
      if (body[key] !== undefined) {
        announcement[key] = body[key];
      }
    }

    const problem = announcementTextProblem(announcement.title, announcement.message);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    await announcement.save();
    return NextResponse.json({ message: 'Announcement updated successfully', announcement });
  } catch (error) {
    return handleApiError(error, 'Failed to update announcement', '[PATCH /provider/announcements/[id]]');
  }
}
