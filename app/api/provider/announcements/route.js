import { NextResponse } from 'next/server';
import { withProviderAuth } from '@/lib/middleware/withProviderAuth';
import { handleApiError } from '@/lib/utils/validation';
import { announcementTextProblem, PRIORITIES } from '@/lib/utils/announcements';
import { deliverAnnouncement } from '@/lib/services/announcement.service';
import { sequelize, Announcement, Hospital } from '@/lib/db/models/index';

// GET /api/provider/announcements — list all broadcasts & stats
export async function GET(request) {
  const { admin, errorResponse } = await withProviderAuth(request);
  if (errorResponse) return errorResponse;

  try {
    const announcements = await Announcement.findAll({
      order: [
        ['is_pinned', 'DESC'],
        ['createdAt', 'DESC'],
      ],
      include: [
        {
          model: Hospital,
          attributes: ['id', 'name', 'address'],
          required: false,
        },
      ],
    });

    const totalBroadcasts = announcements.length;
    const urgentCount = announcements.filter(a => a.priority === 'urgent').length;
    const pinnedCount = announcements.filter(a => a.is_pinned).length;
    const globalCount = announcements.filter(a => a.target_type === 'all').length;

    return NextResponse.json({
      announcements,
      stats: {
        totalBroadcasts,
        urgentCount,
        pinnedCount,
        globalCount,
      },
    });
  } catch (error) {
    console.error('Error fetching announcements:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// POST /api/provider/announcements — create broadcast & dispatch in-app notifications
export async function POST(request) {
  const { admin, errorResponse } = await withProviderAuth(request);
  if (errorResponse) return errorResponse;

  try {
    const body = await request.json();
    const { title, message, priority = 'info', target_type = 'all', target_hospital_id = null, is_pinned = false } = body;

    if (!title || !title.trim()) {
      return NextResponse.json({ error: 'Announcement title is required' }, { status: 400 });
    }
    if (!message || !message.trim()) {
      return NextResponse.json({ error: 'Announcement message is required' }, { status: 400 });
    }

    const problem = announcementTextProblem(title, message);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    if (!PRIORITIES.includes(priority)) {
      return NextResponse.json({ error: 'priority must be info, warning, or urgent' }, { status: 400 });
    }
    if (!['all', 'hospital'].includes(target_type)) {
      return NextResponse.json({ error: 'target_type must be all or hospital' }, { status: 400 });
    }
    if (target_type === 'hospital' && !target_hospital_id) {
      return NextResponse.json({ error: 'Target hospital must be selected for single-hospital announcements' }, { status: 400 });
    }

    // Validate the target before opening a transaction.
    if (target_type === 'hospital') {
      const targetHospital = await Hospital.findByPk(target_hospital_id);
      if (!targetHospital) {
        return NextResponse.json({ error: 'Target hospital not found' }, { status: 404 });
      }
    }

    // Announcement and all delivery records are created atomically. If the feed
    // dispatch fails, the announcement is rolled back rather than left orphaned.
    const { announcement, deliveredCount } = await sequelize.transaction(async (t) => {
      const created = await Announcement.create({
        title: title.trim(),
        message: message.trim(),
        priority,
        target_type,
        target_hospital_id: target_type === 'hospital' ? target_hospital_id : null,
        sender_name: admin.name || 'TiniTraker Superadmin',
        is_pinned: Boolean(is_pinned),
      }, { transaction: t });

      return { announcement: created, deliveredCount: await deliverAnnouncement(created, t) };
    });

    return NextResponse.json({
      message: 'Announcement broadcast created successfully',
      announcement,
      delivered_count: deliveredCount,
    }, { status: 201 });
  } catch (error) {
    return handleApiError(error, 'Failed to send announcement', '[POST /provider/announcements]');
  }
}
