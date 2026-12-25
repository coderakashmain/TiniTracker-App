import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/middleware/withAuth';
import { sequelize, Patient, PatientStage, StageTemplate, Hospital, PatientHistory } from '@/lib/db/models/index';
import { canAccessPatientAsync, doctorStageType, hasPermission } from '@/lib/utils/rbac';
import { createAppNotif } from '@/lib/services/appNotif.service';
import { planEddUpdate, saveEddUpdate, notifyEddUpdate } from '@/lib/services/edd.service';
import { recalculateOnDobChange } from '@/lib/services/stage.service';
import { normalizeWhatsappNumber, WHATSAPP_NUMBER_HINT } from '@/lib/utils/phone';
import {
  ageProblem, childDobRange, cleanText, dateProblem, genderProblem, nameProblem, textProblem,
} from '@/lib/utils/patientRules';

// What a profile field may contain. Returns { value } to save or { problem }.
function readProfileField(field, raw, patient) {
  switch (field) {
    case 'name':
      return { problem: nameProblem(raw), value: cleanText(raw) };
    case 'whatsapp_number': {
      const value = normalizeWhatsappNumber(raw);
      return { problem: value ? null : WHATSAPP_NUMBER_HINT, value };
    }
    case 'age':
      return { problem: ageProblem(raw, patient.patient_type), value: raw === '' || raw === null ? null : Number(raw) };
    case 'address':
      return { problem: cleanText(raw) ? textProblem(raw, 'Address', 500) : 'Address is required', value: cleanText(raw) };
    case 'notes':
      return { problem: textProblem(raw, 'Notes', 5000), value: cleanText(raw) };
    case 'child_name':
      return { problem: raw ? nameProblem(raw, 'Child name', 100) : null, value: cleanText(raw) };
    case 'child_gender':
      return { problem: genderProblem(raw), value: raw || null };
    case 'child_dob':
      return { problem: dateProblem("Child's date of birth", raw, childDobRange()), value: raw || null };
  }
}

// GET /api/patients/[id]
export async function GET(request, { params }) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  if (!(await hasPermission(user, 'patients.view'))) {
    return NextResponse.json({ error: 'Access denied: you do not have permission to view patients' }, { status: 403 });
  }

  try {
    const { id } = await params;
    const patient = await Patient.findByPk(id, {
      include: [
        { model: PatientStage, as: 'stages', include: [{ model: StageTemplate, as: 'template' }] },
        { model: Hospital, attributes: ['id', 'name', 'phone'] }
      ]
    });
    if (!patient) return NextResponse.json({ error: 'Patient not found' }, { status: 404 });
    if (patient.hospital_id !== user.hospital_id)
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    // Doctors can only access patient types they are permitted to view.
    if (!(await canAccessPatientAsync(user, patient.patient_type)))
      return NextResponse.json({ error: 'Access denied — patient type mismatch' }, { status: 403 });

    // A doctor gets the visits of their own department only, like the stages list.
    const stageType = (await hasPermission(user, 'patients.view_all_types')) ? null : doctorStageType(user);
    const data = patient.toJSON();
    if (stageType) data.stages = data.stages.filter((s) => s.template?.type === stageType);
    return NextResponse.json(data);
  } catch (err) {
    console.error('Fetch patient error:', err);
    return NextResponse.json({ error: 'Failed to fetch patient' }, { status: 500 });
  }
}

// PATCH /api/patients/[id]  — edit patient details
// EDD/LMP changes are NEVER applied directly here; they are routed through the
// same authoritative service used by PUT /api/patients/[id]/edd so the timeline
// is always recalculated and an EDD audit entry is always written.
export async function PATCH(request, { params }) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  if (!(await hasPermission(user, 'patients.edit'))) {
    return NextResponse.json({ error: 'Access denied: you do not have permission to edit patient records' }, { status: 403 });
  }

  try {
    const { id } = await params;
    const patient = await Patient.findByPk(id, {
      include: [{ model: Hospital, attributes: ['name', 'phone'] }],
    });
    if (!patient) return NextResponse.json({ error: 'Patient not found' }, { status: 404 });
    if (patient.hospital_id !== user.hospital_id)
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    if (!(await canAccessPatientAsync(user, patient.patient_type)))
      return NextResponse.json({ error: 'Access denied — patient type mismatch' }, { status: 403 });

    const body = await request.json();

    // Profile fields only — EDD/LMP are handled by the shared service below.
    const profileFields = ['name', 'whatsapp_number', 'age', 'address', 'notes', 'child_name', 'child_gender', 'child_dob'];
    const eddFields = ['edd', 'edd_source', 'lmp_date', 'ultrasound_scan_date'];
    const hasEddChange = eddFields.some((field) => body[field] !== undefined);

    if (hasEddChange && !(patient.patient_type === 'pregnant' || patient.patient_type === 'both')) {
      return NextResponse.json({ error: 'EDD/LMP can only be updated for pregnant patients' }, { status: 400 });
    }

    if (!hasEddChange && !profileFields.some((field) => body[field] !== undefined)) {
      return NextResponse.json({ error: 'No valid fields provided' }, { status: 400 });
    }

    // Everything is checked before anything is saved. Only fields that change are
    // checked, so an old record can be corrected one field at a time.
    const updates = {};
    for (const field of profileFields) {
      if (body[field] === undefined || body[field] === patient[field]) continue;
      const { problem, value } = readProfileField(field, body[field], patient);
      if (value === (patient[field] ?? null)) continue;
      if (problem) return NextResponse.json({ error: problem }, { status: 400 });
      updates[field] = value;
    }
    if (updates.child_dob && patient.patient_type !== 'immunization') {
      return NextResponse.json({
        error: 'This birth date comes from the delivery record. Correct it there.',
      }, { status: 400 });
    }

    const plan = hasEddChange
      ? planEddUpdate(patient, {
        edd:                  body.edd,
        edd_source:           body.edd_source,
        lmp_date:             body.lmp_date,
        ultrasound_scan_date: body.ultrasound_scan_date,
      })
      : null;

    const changed = Object.keys(updates);
    const oldDob = patient.child_dob;

    // All of it is saved, or none of it.
    const eddResult = await sequelize.transaction(async (t) => {
      if (changed.length) {
        await patient.update(updates, { transaction: t });
        if (updates.child_dob) await recalculateOnDobChange(patient, { transaction: t });

        await PatientHistory.create({
          patient_id:        patient.id,
          hospital_id:       patient.hospital_id,
          event_type:        'patient_edited',
          event_data:        {
            fields_changed: changed,
            reason: body.reason || 'not_specified',
            ...(updates.child_dob ? { old_dob: oldDob, new_dob: updates.child_dob } : {}),
          },
          performed_by:      user.id,
          performed_by_role: user.role,
        }, { transaction: t });
      }
      return plan ? saveEddUpdate({ patient, user, plan, reason: body.reason, transaction: t }) : null;
    });

    if (changed.length) {
      createAppNotif({
        hospital_id:  patient.hospital_id,
        event_type:   'patient_edited',
        title:        `Patient details updated: ${patient.name}`,
        body:         `Updated by ${user.name || 'staff'}: ${changed.join(', ')}`,
        patient_id:   patient.id,
        patient_name: patient.name,
        actor_id:     user.id,
        actor_name:   user.name || null,
        meta:         { fields_changed: changed },
      });
    }
    if (plan) await notifyEddUpdate({ patient, user, plan, reason: body.reason });

    const updated = await Patient.findByPk(id);
    return NextResponse.json({
      ...updated.toJSON(),
      ...(eddResult ? { edd_update: eddResult } : {}),
    });
  } catch (err) {
    if (err.status) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('PATCH patient error:', err);
    return NextResponse.json({ error: 'Failed to update patient' }, { status: 500 });
  }
}
