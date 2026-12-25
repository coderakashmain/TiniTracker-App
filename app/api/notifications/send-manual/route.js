import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/middleware/withAuth';
import { Patient, Hospital } from '@/lib/db/models/index';
import { sendWhatsApp } from '@/lib/services/whatsapp.service';
import { canAccessPatientAsync, hasPermission } from '@/lib/utils/rbac';

// POST /api/notifications/send-manual
export async function POST(request) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  if (!(await hasPermission(user, 'notifications.send_manual'))) {
    return NextResponse.json({ error: 'Access denied: you do not have permission to send manual messages' }, { status: 403 });
  }

  try {
    const { patient_id, message } = await request.json();
    if (!patient_id || !message)
      return NextResponse.json({ error: 'patient_id and message required' }, { status: 400 });

    const patient = await Patient.findByPk(patient_id, {
      include: [{ model: Hospital, attributes: ['name', 'phone'] }]
    });
    if (!patient) return NextResponse.json({ error: 'Patient not found' }, { status: 404 });
    if (patient.hospital_id !== user.hospital_id)
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    if (!(await canAccessPatientAsync(user, patient.patient_type)))
      return NextResponse.json({ error: 'Access denied — patient type mismatch' }, { status: 403 });

    const result = await sendWhatsApp(patient.whatsapp_number, 'manual', {
      patient_name:   patient.name,
      custom_message: message,
      hospital_name:  patient.Hospital?.name,
    }, patient.id, null, patient.hospital_id, null, { id: user.id, name: user.name || null });

    if (!result.success) {
      return NextResponse.json({
        error: 'WhatsApp did not accept the message, so it was not sent. It is saved as failed under Notifications.',
      }, { status: 502 });
    }

    return NextResponse.json({ message: 'Manual notification sent' });
  } catch (err) {
    console.error('Manual notification error:', err);
    return NextResponse.json({ error: 'Failed to send notification' }, { status: 500 });
  }
}
