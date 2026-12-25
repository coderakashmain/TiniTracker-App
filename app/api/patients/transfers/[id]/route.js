import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/middleware/withAuth';
import { sequelize, Patient, PatientHistory, Hospital, TransferRequest } from '@/lib/db/models/index';
import { canAccessPatientAsync, hasPermission } from '@/lib/utils/rbac';
import { createAppNotif } from '@/lib/services/appNotif.service';
import { planLimitProblem } from '@/lib/utils/subscriptions';

// PATCH /api/patients/transfers/[id]
// Body: { action: 'approve', patient_id } | { action: 'decline' } | { action: 'cancel' }
// The hospital that has the patient approves or declines; the asking one cancels.
export async function PATCH(request, { params }) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  try {
    const { id } = await params;
    const { action, patient_id } = await request.json();
    if (!['approve', 'decline', 'cancel'].includes(action)) {
      return NextResponse.json({ error: 'action must be approve, decline or cancel' }, { status: 400 });
    }

    const transfer = await TransferRequest.findByPk(id);
    const ownSide = action === 'cancel' ? transfer?.to_hospital_id : transfer?.from_hospital_id;
    if (!transfer || ownSide !== user.hospital_id) {
      return NextResponse.json({ error: 'Transfer request not found' }, { status: 404 });
    }

    const needed = action === 'cancel' ? 'patients.create' : 'patients.delete';
    if (!(await hasPermission(user, needed))) {
      return NextResponse.json({ error: 'Access denied: you do not have permission to answer transfer requests' }, { status: 403 });
    }

    let patient = null;
    if (action === 'approve') {
      patient = patient_id ? await Patient.findByPk(patient_id) : null;
      if (!patient || patient.hospital_id !== user.hospital_id || patient.whatsapp_number !== transfer.whatsapp_number) {
        return NextResponse.json({ error: 'Choose which patient to transfer' }, { status: 400 });
      }
      if (!(await canAccessPatientAsync(user, patient.patient_type))) {
        return NextResponse.json({ error: 'Access denied — patient type mismatch' }, { status: 403 });
      }
    }

    const newHospital = await Hospital.findByPk(transfer.to_hospital_id, { attributes: ['id', 'name'] });
    if (action === 'approve' && !newHospital) {
      return NextResponse.json({ error: 'The hospital that asked no longer exists' }, { status: 409 });
    }

    const status = { approve: 'approved', decline: 'declined', cancel: 'cancelled' }[action];
    const done = await sequelize.transaction(async (t) => {
      if (patient?.status === 'active') {
        await Hospital.findByPk(transfer.to_hospital_id, { transaction: t, lock: t.LOCK.UPDATE });
        if (await planLimitProblem(transfer.to_hospital_id, 'patients', { transaction: t })) return 'full';
      }
      // Only the first answer counts.
      const [changed] = await TransferRequest.update(
        { status, patient_id: patient?.id || null, decided_by: user.id, decided_at: new Date() },
        { where: { id: transfer.id, status: 'pending' }, transaction: t }
      );
      if (!changed) return false;
      if (!patient) return true;

      const [moved] = await Patient.update(
        { hospital_id: transfer.to_hospital_id },
        { where: { id: patient.id, hospital_id: user.hospital_id }, transaction: t }
      );
      if (!moved) throw new Error('Patient is no longer at this hospital');

      await PatientHistory.create({
        patient_id:        patient.id,
        hospital_id:       transfer.to_hospital_id,
        event_type:        'hospital_transferred',
        event_data: {
          from_hospital_id:   user.hospital_id,
          from_hospital_name: user.Hospital?.name || null,
          to_hospital_id:     transfer.to_hospital_id,
          to_hospital_name:   newHospital.name,
          requested_by_name:  transfer.requested_by_name,
          approved_by_name:   user.name || null,
        },
        performed_by:      user.id,
        performed_by_role: user.role,
      }, { transaction: t });
      return true;
    });

    if (done === 'full') {
      return NextResponse.json({
        error: 'The hospital that asked has no room for more patients on its plan. It has to upgrade first.',
        code: 'plan_limit',
      }, { status: 409 });
    }
    if (!done) {
      return NextResponse.json({ error: 'This request was already answered' }, { status: 409 });
    }

    if (action !== 'cancel') {
      await createAppNotif({
        hospital_id:  transfer.to_hospital_id,
        event_type:   'transfer_answered',
        title:        action === 'approve' ? `Transfer approved: ${patient.name}`.slice(0, 200) : `Transfer declined: ${transfer.patient_name}`,
        body:         action === 'approve'
          ? 'The patient, with all visits and history, is now in your patient list.'
          : 'The other hospital declined. You can still register them as a new patient.',
        patient_id:   patient?.id,
        patient_name: patient?.name?.slice(0, 100),
        meta:         { transfer_id: transfer.id },
      });
    }

    return NextResponse.json({ message: `Transfer ${status}`, status });
  } catch (err) {
    console.error('Answer transfer error:', err);
    return NextResponse.json({ error: 'Failed to answer the transfer request' }, { status: 500 });
  }
}
