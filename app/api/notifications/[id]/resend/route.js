import { NextResponse } from 'next/server';
import { Op } from 'sequelize';
import { withAuth } from '@/lib/middleware/withAuth';
import { Notification, Patient, PatientStage, Hospital } from '@/lib/db/models/index';
import { resendNotification } from '@/lib/services/whatsapp.service';
import { careScope, hasPermission, inScope } from '@/lib/utils/rbac';
import { messagesInScope } from '@/lib/services/careScope.service';
import { addDaysToDateOnly, todayDateOnly } from '@/lib/utils/dates';

/**
 * Why this message is no longer true and must not go out again, or null. Messages
 * are sent as they were written, so "tomorrow" or an old date would mislead.
 */
function outdatedReason({ type, message_body: body, scheduled_date: date }, patient, stage) {
  if (type === 'manual') return null; // written by staff
  if (patient.status === 'inactive') return 'This patient is deactivated, so the message was not sent.';

  const today = todayDateOnly();
  const old = 'This message is out of date, so it was not sent again.';
  const isAbout = (day) => Boolean(day) && (date === day || (!date && Boolean(body?.includes(day))));
  const isOpen = ['pending', 'notified'].includes(stage?.status);

  // "Your next appointment is … on <date>" and "… is scheduled for <date>"
  const announced = body?.match(/(?:next appointment is|scheduled for)[^]*?\*(\d{4}-\d{2}-\d{2})\*/)?.[1];
  if (announced && announced < today) return old;

  switch (type) {
    case 'reminder_7d':
    case 'reminder_1d':
    case 'reminder_today': {
      if (!isOpen || !isAbout(stage.scheduled_date)) return 'This visit was changed since, so the reminder was not sent again.';
      if (type === 'reminder_1d' && stage.scheduled_date !== addDaysToDateOnly(today, 1)) return old;
      if (type === 'reminder_today' && stage.scheduled_date !== today) return old;
      return null;
    }
    case 'missed':
      return stage?.status === 'missed' && isAbout(stage.scheduled_date) ? null : 'This visit was changed since, so the message was not sent again.';
    case 'stage_rescheduled':
      return isOpen && stage.scheduled_date >= today && body?.includes(stage.scheduled_date) ? null : 'This visit was changed since, so the message was not sent again.';
    case 'stage_complete':
      return stage?.status === 'visited' ? null : old;
    case 'stage_skipped':
      return stage?.status === 'skipped' ? null : old;
    case 'edd_updated':
      return !patient.delivery_date && body?.includes(patient.edd) ? null : 'The due date was changed since, so the message was not sent again.';
    default:
      return null;
  }
}

// POST /api/notifications/[id]/resend
export async function POST(request, { params }) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  if (!(await hasPermission(user, 'notifications.send_manual'))) {
    return NextResponse.json({ error: 'Access denied: you do not have permission to resend notifications' }, { status: 403 });
  }

  try {
    const { id } = await params;
    const scope = await careScope(user);
    const notification = await Notification.findOne({
      where: { id, [Op.and]: messagesInScope(scope) },
      include: [
        {
          model: Patient,
          where: { hospital_id: user.hospital_id },
          required: true,
          include: [{ model: Hospital, attributes: ['name'] }],
        },
        { model: PatientStage },
      ],
    });
    if (!notification || !inScope(scope, notification.Patient.patient_type))
      return NextResponse.json({ error: 'Notification not found' }, { status: 404 });

    const patient = notification.Patient;
    const outdated = outdatedReason(notification, patient, notification.PatientStage);
    if (outdated) return NextResponse.json({ error: outdated }, { status: 409 });

    if (!notification.message_body) {
      const hosp = patient.Hospital?.name || 'your hospital';
      notification.message_body = `Dear ${patient.name},\n\nThis is a follow-up message from *${hosp}*. Please contact us if you require any assistance.\n\nRegards,\n*${hosp}*`;
    }

    // Always the number the patient has now, not the one it went to before.
    const { success, error } = await resendNotification(notification, {
      to: patient.whatsapp_number,
      hospitalId: patient.hospital_id,
      actor: user,
      timeout: 45000,
    });

    return NextResponse.json({
      message: success ? `Sent to ${patient.whatsapp_number}.` : `The message was not sent: ${error}`,
      status: success ? 'sent' : 'failed',
      error,
    });
  } catch (err) {
    console.error('Resend notification error:', err.message);
    return NextResponse.json({ error: 'Failed to resend notification' }, { status: 500 });
  }
}
