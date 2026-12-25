import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/middleware/withAuth';
import { Patient } from '@/lib/db/models/index';
import { canAccessPatient, hasPermission } from '@/lib/utils/rbac';
import { normalizeWhatsappNumber } from '@/lib/utils/phone';

// GET /api/patients/lookup?whatsapp=... — this hospital's patients on a number.
// Says nothing about other hospitals' patients.
export async function GET(request) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  if (!(await hasPermission(user, 'patients.view'))) {
    return NextResponse.json({ error: 'Access denied: you do not have permission to view patients' }, { status: 403 });
  }

  try {
    const number = normalizeWhatsappNumber(new URL(request.url).searchParams.get('whatsapp'));
    if (!number) return NextResponse.json({ error: 'A valid 10-digit WhatsApp number is required' }, { status: 400 });

    const rows = await Patient.findAll({
      where: { hospital_id: user.hospital_id, whatsapp_number: number },
      order: [['createdAt', 'DESC']],
    });
    const seeAllTypes = await hasPermission(user, 'patients.view_all_types');
    const patients = rows.filter((p) => seeAllTypes || canAccessPatient(user, p.patient_type));

    if (!patients.length) return NextResponse.json({ error: 'Patient not found' }, { status: 404 });
    return NextResponse.json({ patients });
  } catch (err) {
    console.error('Lookup error:', err);
    return NextResponse.json({ error: 'Lookup failed' }, { status: 500 });
  }
}
