import { NextResponse } from 'next/server';
import { Op } from 'sequelize';
import { withAuth } from '@/lib/middleware/withAuth';
import { sequelize, Patient, Hospital, TransferRequest } from '@/lib/db/models/index';
import { canAccessPatient, canAccessPatientAsync, hasPermission } from '@/lib/utils/rbac';
import { createAppNotif } from '@/lib/services/appNotif.service';
import { normalizeWhatsappNumber } from '@/lib/utils/phone';
import { planLimitProblem } from '@/lib/utils/subscriptions';

const RECENT_DAYS = 14;

async function hospitalNames(ids) {
  const rows = await Hospital.findAll({ where: { id: ids }, attributes: ['id', 'name'], raw: true });
  return new Map(rows.map((h) => [h.id, h.name]));
}

// GET /api/patients/transfers — requests waiting for us, and the ones we sent
export async function GET(request) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  try {
    // Giving a patient away is as final as deactivating one, so same permission.
    const [canDecide, canAsk] = await Promise.all([
      hasPermission(user, 'patients.delete'),
      hasPermission(user, 'patients.create'),
    ]);

    const [incoming, outgoing] = await Promise.all([
      canDecide
        ? TransferRequest.findAll({
            where: { from_hospital_id: user.hospital_id, status: 'pending' },
            order: [['createdAt', 'ASC']],
            raw: true,
          })
        : [],
      canAsk
        ? TransferRequest.findAll({
            where: {
              to_hospital_id: user.hospital_id,
              [Op.or]: [
                { status: 'pending' },
                {
                  status: ['approved', 'declined'],
                  decided_at: { [Op.gte]: new Date(Date.now() - RECENT_DAYS * 86400000) },
                },
              ],
            },
            order: [['createdAt', 'DESC']],
            limit: 20,
            raw: true,
          })
        : [],
    ]);

    const names = await hospitalNames(incoming.map((r) => r.to_hospital_id));
    const ours = incoming.length
      ? await Patient.findAll({
          where: { hospital_id: user.hospital_id, whatsapp_number: incoming.map((r) => r.whatsapp_number) },
          attributes: ['id', 'name', 'patient_type', 'child_name', 'status', 'whatsapp_number'],
          raw: true,
        })
      : [];
    const seeAllTypes = await hasPermission(user, 'patients.view_all_types');

    return NextResponse.json({
      incoming: incoming.map((r) => ({
        id:                r.id,
        hospital_name:     names.get(r.to_hospital_id) || 'Another hospital',
        requested_by_name: r.requested_by_name,
        whatsapp_number:   r.whatsapp_number,
        patient_name:      r.patient_name,
        patient_type:      r.patient_type,
        createdAt:         r.createdAt,
        matches: ours
          .filter((p) => p.whatsapp_number === r.whatsapp_number && (seeAllTypes || canAccessPatient(user, p.patient_type)))
          .map(({ id, name, patient_type, child_name, status }) => ({ id, name, patient_type, child_name, status })),
      })),
      // Never say which hospital has the patient; an approved one is ours now.
      outgoing: outgoing.map((r) => ({
        id:              r.id,
        whatsapp_number: r.whatsapp_number,
        patient_name:    r.patient_name,
        status:          r.status,
        patient_id:      r.status === 'approved' ? r.patient_id : null,
        createdAt:       r.createdAt,
      })),
    });
  } catch (err) {
    console.error('List transfers error:', err);
    return NextResponse.json({ error: 'Failed to load transfer requests' }, { status: 500 });
  }
}

// POST /api/patients/transfers — ask the hospital(s) that have this number
// Body: { whatsapp_number, patient_name, patient_type }
export async function POST(request) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  if (!(await hasPermission(user, 'patients.create'))) {
    return NextResponse.json({ error: 'Access denied: you do not have permission to ask for a transfer' }, { status: 403 });
  }

  try {
    const body = await request.json();
    const number = normalizeWhatsappNumber(body?.whatsapp_number);
    const patientName = String(body?.patient_name || '').trim().slice(0, 150);
    const patientType = body?.patient_type;

    if (!number) return NextResponse.json({ error: 'A valid 10-digit WhatsApp number is required' }, { status: 400 });
    if (!patientName) return NextResponse.json({ error: 'The patient\'s name is required' }, { status: 400 });
    if (!['pregnant', 'immunization'].includes(patientType)) {
      return NextResponse.json({ error: 'patient_type must be pregnant or immunization' }, { status: 400 });
    }
    if (!(await canAccessPatientAsync(user, patientType))) {
      return NextResponse.json({ error: 'Access denied — patient type mismatch' }, { status: 403 });
    }

    const planProblem = await planLimitProblem(user.hospital_id, 'patients');
    if (planProblem) return NextResponse.json({ error: planProblem, code: 'plan_limit' }, { status: 409 });

    const holders = await Patient.findAll({
      where: { whatsapp_number: number, hospital_id: { [Op.ne]: user.hospital_id } },
      attributes: ['hospital_id'],
      group: ['hospital_id'],
      raw: true,
    });
    if (!holders.length) {
      return NextResponse.json({ error: 'No other hospital has a patient with this number' }, { status: 404 });
    }

    // Our hospital row is locked so a double click can't ask twice.
    const created = await sequelize.transaction(async (t) => {
      await Hospital.findByPk(user.hospital_id, { transaction: t, lock: t.LOCK.UPDATE });
      const waiting = await TransferRequest.findAll({
        where: { to_hospital_id: user.hospital_id, whatsapp_number: number, status: 'pending' },
        attributes: ['from_hospital_id'],
        transaction: t,
        raw: true,
      });
      const asked = new Set(waiting.map((w) => w.from_hospital_id));
      const rows = holders.filter((h) => !asked.has(h.hospital_id)).map((h) => ({
        from_hospital_id:  h.hospital_id,
        to_hospital_id:    user.hospital_id,
        whatsapp_number:   number,
        patient_name:      patientName,
        patient_type:      patientType,
        requested_by:      user.id,
        requested_by_name: user.name || null,
      }));
      return TransferRequest.bulkCreate(rows, { transaction: t });
    });

    if (!created.length) {
      return NextResponse.json({ error: 'A transfer request for this number is already waiting for an answer' }, { status: 409 });
    }

    for (const r of created) {
      await createAppNotif({
        hospital_id: r.from_hospital_id,
        event_type:  'transfer_requested',
        title:       `Transfer request from ${user.Hospital?.name || 'another hospital'}`.slice(0, 200),
        body:        `They ask for ${patientName} (${number}). An admin can approve or decline it on the Patients page.`,
        meta:        { transfer_id: r.id },
      });
    }

    return NextResponse.json({ message: 'Request sent. You will be notified when the other hospital answers.' }, { status: 201 });
  } catch (err) {
    console.error('Create transfer error:', err);
    return NextResponse.json({ error: 'Failed to send the transfer request' }, { status: 500 });
  }
}
