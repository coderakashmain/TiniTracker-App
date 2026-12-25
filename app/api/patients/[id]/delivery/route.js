import { NextResponse } from 'next/server';
import { Op } from 'sequelize';
import { withAuth } from '@/lib/middleware/withAuth';
import { sequelize, Patient, PatientStage, StageTemplate, PatientHistory, Hospital } from '@/lib/db/models/index';
import { generateStages, recalculateOnDobChange } from '@/lib/services/stage.service';
import { sendWhatsApp } from '@/lib/services/whatsapp.service';
import { createAppNotif } from '@/lib/services/appNotif.service';
import { hasPermission, canAccessPatientAsync } from '@/lib/utils/rbac';
import { addDaysToDateOnly, todayDateOnly } from '@/lib/utils/dates';
import { planLimitProblem } from '@/lib/utils/subscriptions';
import {
  cleanText, dateProblem, deliveryDateProblem, deliveryModeProblem, firstProblem, genderProblem,
  nameProblem, textProblem,
} from '@/lib/utils/patientRules';

function optionalNumber(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

/** Load the patient when this user may record or correct the delivery. */
async function findPatientForDelivery(user, id) {
  const refuse = (error, status) => ({ errorResponse: NextResponse.json({ error }, { status }) });
  const patient = await Patient.findByPk(id, {
    include: [{ model: Hospital, attributes: ['name', 'phone'] }],
  });
  if (!patient) return refuse('Patient not found', 404);
  if (patient.hospital_id !== user.hospital_id) return refuse('Access denied', 403);
  if (!(await canAccessPatientAsync(user, patient.patient_type))) {
    return refuse('Access denied — patient type mismatch', 403);
  }
  const canRecordDelivery = (await hasPermission(user, 'stages.record_delivery'))
    || (await hasPermission(user, 'patients.edit'));
  if (!canRecordDelivery) return refuse('Access denied: you do not have permission to record deliveries', 403);
  return { patient };
}

/** Check a delivery form. Returns { problem } or { values } ready to save. */
function readDelivery(body, patient) {
  const childDob = body.child_dob || body.delivery_date;
  const deliveryDate = body.delivery_date || childDob;
  const birthWeight = optionalNumber(body.birth_weight);
  const apgar1 = optionalNumber(body.apgar_1min);
  const apgar5 = optionalNumber(body.apgar_5min);
  const notes = body.delivery_notes !== undefined ? body.delivery_notes : body.notes;
  const apgarProblem = (label, value) => (
    value !== null && !(Number.isInteger(value) && value >= 0 && value <= 10)
      ? `${label} must be a whole number from 0 to 10` : null
  );

  const problem = firstProblem(
    !deliveryDate && 'Delivery date is required',
    deliveryDateProblem(deliveryDate, patient),
    // Usually the same day; a day more covers a delivery around midnight.
    childDob !== deliveryDate && dateProblem("Baby's date of birth", childDob, {
      min: deliveryDate,
      max: [addDaysToDateOnly(deliveryDate, 1), todayDateOnly()].sort()[0],
    }),
    deliveryModeProblem(body.delivery_mode),
    birthWeight !== null && !(birthWeight > 0 && birthWeight <= 20) && 'Birth weight must be a valid weight in kg',
    apgarProblem('APGAR at 1 minute', apgar1),
    apgarProblem('APGAR at 5 minutes', apgar5),
    body.child_name && nameProblem(body.child_name, 'Baby name', 100),
    genderProblem(body.child_gender),
    textProblem(notes, 'Delivery notes', 5000),
  );
  if (problem) return { problem };

  return {
    values: {
      delivery_date:  deliveryDate,
      delivery_mode:  body.delivery_mode || null,
      birth_weight:   birthWeight,
      apgar_1min:     apgar1,
      apgar_5min:     apgar5,
      delivery_notes: cleanText(notes),
      child_dob:      childDob,
      child_name:     cleanText(body.child_name),
      child_gender:   body.child_gender || null,
    },
  };
}

// POST /api/patients/[id]/delivery
export async function POST(request, { params }) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  try {
    const body = (await request.json()) || {};
    const { id } = await params;
    const { patient, errorResponse: refused } = await findPatientForDelivery(user, id);
    if (refused) return refused;

    // Delivery is only valid for an active pregnancy.
    if (!(patient.patient_type === 'pregnant' || patient.patient_type === 'both')) {
      return NextResponse.json({ error: 'Delivery can only be recorded for pregnant patients' }, { status: 400 });
    }

    // Duplicate guard — a delivery must only be recorded once.
    if (patient.delivery_date || patient.child_dob) {
      return NextResponse.json({ error: 'Delivery has already been recorded for this patient' }, { status: 409 });
    }

    const { problem, values } = readDelivery(body, patient);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    const deliveryTemplate = await StageTemplate.findOne({ where: { stage_code: 'DELIVERY' } });

    // Delivery record + pregnancy closure + immunization generation are atomic.
    const planProblem = await sequelize.transaction(async (t) => {
      // Recording a delivery makes the patient active again, so it needs a free place.
      if (patient.status !== 'active') {
        await Hospital.findByPk(patient.hospital_id, { transaction: t, lock: t.LOCK.UPDATE });
        const full = await planLimitProblem(patient.hospital_id, 'patients', { transaction: t });
        if (full) return full;
      }

      await patient.update({
        ...values,
        // 'both' = visible in pregnancy history AND active immunization journey.
        patient_type: patient.patient_type === 'pregnant' ? 'both' : patient.patient_type,
        status: 'active',
      }, { transaction: t });

      if (deliveryTemplate) {
        await PatientStage.update(
          {
            status: 'visited',
            actual_visit_date: values.delivery_date,
            recorded_by: user.id,
          },
          { where: { patient_id: patient.id, stage_template_id: deliveryTemplate.id }, transaction: t }
        );
      }

      // Close any remaining pregnancy stages.
      const pregTemplates = await StageTemplate.findAll({
        where: { type: 'pregnancy', stage_code: { [Op.ne]: 'DELIVERY' } },
        attributes: ['id'],
        transaction: t,
      });
      const pregIds = pregTemplates.map((tpl) => tpl.id);
      if (pregIds.length > 0) {
        await PatientStage.update(
          {
            status: 'skipped',
            skip_reason: 'delivery_completed',
            recorded_by: user.id,
          },
          {
            where: {
              patient_id: patient.id,
              stage_template_id: { [Op.in]: pregIds },
              status: { [Op.in]: ['pending', 'notified'] },
            },
            transaction: t,
          }
        );
      }

      // Idempotent: existing immunization rows are never duplicated.
      // Doses already due (delivery entered late) stay open as missed, not skipped.
      await generateStages(patient, 'immunization', { transaction: t, pastStatus: 'missed' });
      return null;
    });
    if (planProblem) return NextResponse.json({ error: planProblem, code: 'plan_limit' }, { status: 409 });

    const firstImmStage = await PatientStage.findOne({
      where: { patient_id: patient.id, status: 'pending' },
      include: [{ model: StageTemplate, as: 'template', where: { type: 'immunization' } }],
      order: [['scheduled_date', 'ASC']],
    });

    try {
      await sendWhatsApp(patient.whatsapp_number, 'delivery_recorded', {
        patient_name:   patient.name,
        child_name:     values.child_name || 'your baby',
        first_imm:      firstImmStage?.template?.stage_name || 'At Birth',
        first_imm_date: firstImmStage?.scheduled_date || values.child_dob,
        hospital_name:  patient.Hospital?.name,
      }, patient.id, null, patient.hospital_id);
    } catch (waErr) {
      console.error('[Delivery] WhatsApp notify failed:', waErr.message);
    }

    await PatientHistory.create({
      patient_id:        patient.id,
      hospital_id:       patient.hospital_id,
      event_type:        'delivery_recorded',
      event_data:        values,
      performed_by:      user.id,
      performed_by_role: user.role,
    });

    createAppNotif({
      hospital_id:  patient.hospital_id,
      event_type:   'delivery_recorded',
      title:        `Delivery recorded: ${patient.name}`,
      body:         `Baby${values.child_name ? ` ${values.child_name}` : ''} born — immunization schedule started. Recorded by ${user.name || 'staff'}.`,
      patient_id:   patient.id,
      patient_name: patient.name,
      actor_id:     user.id,
      actor_name:   user.name || null,
      meta:         values,
    });

    return NextResponse.json({ message: 'Delivery recorded and immunization stages generated' });
  } catch (err) {
    console.error('Record delivery error:', err);
    return NextResponse.json({ error: 'Failed to record delivery' }, { status: 500 });
  }
}

// PATCH /api/patients/[id]/delivery — correct a recorded delivery.
// A new birth date moves every dose that is not given, skipped by staff or rescheduled.
export async function PATCH(request, { params }) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  try {
    const body = (await request.json()) || {};
    const reason = cleanText(body.reason);

    const { id } = await params;
    const { patient, errorResponse: refused } = await findPatientForDelivery(user, id);
    if (refused) return refused;

    if (patient.patient_type !== 'both') {
      return NextResponse.json({ error: 'No delivery is recorded for this patient' }, { status: 409 });
    }

    // Fields that are not sent keep their value.
    const current = {
      delivery_date:  patient.delivery_date || patient.child_dob,
      delivery_mode:  patient.delivery_mode,
      birth_weight:   patient.birth_weight === null ? null : Number(patient.birth_weight),
      apgar_1min:     patient.apgar_1min,
      apgar_5min:     patient.apgar_5min,
      delivery_notes: patient.delivery_notes,
      child_dob:      patient.child_dob,
      child_name:     patient.child_name,
      child_gender:   patient.child_gender,
    };
    const sent = Object.fromEntries(Object.keys(current)
      .filter((key) => body[key] !== undefined)
      .map((key) => [key, body[key]]));
    // The birth date follows a new delivery date unless it is given as well.
    if (sent.delivery_date && sent.child_dob === undefined) sent.child_dob = sent.delivery_date;

    const { problem, values } = readDelivery({ ...current, ...sent }, patient);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    const changed = Object.keys(current).filter((key) => (values[key] ?? null) !== (current[key] ?? null));
    if (!changed.length) return NextResponse.json({ message: 'Nothing changed' });
    if (!reason) return NextResponse.json({ error: 'A reason is required to correct the delivery' }, { status: 400 });

    await sequelize.transaction(async (t) => {
      await patient.update(values, { transaction: t });

      if (changed.includes('delivery_date')) {
        const deliveryTemplate = await StageTemplate.findOne({ where: { stage_code: 'DELIVERY' }, transaction: t });
        if (deliveryTemplate) {
          await PatientStage.update(
            { actual_visit_date: values.delivery_date },
            { where: { patient_id: patient.id, stage_template_id: deliveryTemplate.id }, transaction: t }
          );
        }
      }
      if (changed.includes('child_dob')) await recalculateOnDobChange(patient, { transaction: t });

      await PatientHistory.create({
        patient_id:        patient.id,
        hospital_id:       patient.hospital_id,
        event_type:        'patient_edited',
        event_data: {
          fields_changed: changed,
          reason,
          ...(changed.includes('child_dob') ? { old_dob: current.child_dob, new_dob: values.child_dob } : {}),
        },
        performed_by:      user.id,
        performed_by_role: user.role,
      }, { transaction: t });
    });

    createAppNotif({
      hospital_id:  patient.hospital_id,
      event_type:   'patient_edited',
      title:        `Delivery details corrected: ${patient.name}`,
      body:         `Corrected by ${user.name || 'staff'} (reason: ${reason})`,
      patient_id:   patient.id,
      patient_name: patient.name,
      actor_id:     user.id,
      actor_name:   user.name || null,
      meta:         { fields_changed: changed, reason },
    });

    return NextResponse.json({ message: 'Delivery details corrected', fields_changed: changed });
  } catch (err) {
    console.error('Correct delivery error:', err);
    return NextResponse.json({ error: 'Failed to correct the delivery' }, { status: 500 });
  }
}
