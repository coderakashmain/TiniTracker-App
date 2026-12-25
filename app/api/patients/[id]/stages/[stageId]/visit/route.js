import { NextResponse } from 'next/server';
import { Op } from 'sequelize';
import { withAuth } from '@/lib/middleware/withAuth';
import { sequelize, Patient, PatientStage, StageTemplate, PatientHistory, Hospital } from '@/lib/db/models/index';
import { sendWhatsApp } from '@/lib/services/whatsapp.service';
import { findNextAppointment } from '@/lib/services/stage.service';
import { createAppNotif } from '@/lib/services/appNotif.service';
import { hasPermission, canAccessPatientAsync, canChangeStageAsync } from '@/lib/utils/rbac';
import { dayStart, todayDateOnly } from '@/lib/utils/dates';
import { dateProblem, visitRange } from '@/lib/utils/patientRules';

// PUT /api/patients/[id]/stages/[stageId]/visit
export async function PUT(request, { params }) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  if (!(await hasPermission(user, 'stages.mark_visit'))) {
    return NextResponse.json({ error: 'Access denied: you do not have permission to mark visits as completed' }, { status: 403 });
  }

  try {
    const { id, stageId } = await params;
    const { actual_visit_date, stage_data, notes, next_stage_notes, correction_reason } = await request.json();

    // ── Tenant isolation & patient-type access ────────────────────────────
    const patient = await Patient.findByPk(id, {
      include: [{ model: Hospital, attributes: ['name', 'phone'] }]
    });
    if (!patient) return NextResponse.json({ error: 'Patient not found' }, { status: 404 });
    if (patient.hospital_id !== user.hospital_id)
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    if (!(await canAccessPatientAsync(user, patient.patient_type)))
      return NextResponse.json({ error: 'Access denied — patient type mismatch' }, { status: 403 });

    const stage = await PatientStage.findOne({
      where: { id: stageId, patient_id: id }
    });
    if (!stage) return NextResponse.json({ error: 'Stage not found' }, { status: 404 });

    const template = await StageTemplate.findByPk(stage.stage_template_id);
    if (!template) return NextResponse.json({ error: 'Stage template not found' }, { status: 400 });
    if (!(await canChangeStageAsync(user, template.type))) {
      return NextResponse.json({ error: 'Access denied — this visit belongs to the other department' }, { status: 403 });
    }

    // ── Stage-status guards ──────────────────────────────────────────────
    if (stage.status === 'visited') {
      return NextResponse.json({ error: 'This stage has already been marked as visited' }, { status: 409 });
    }
    // Missed and skipped visits can still be recorded, with a reason.
    if (['missed', 'skipped'].includes(stage.status) && (!correction_reason || !String(correction_reason).trim())) {
      return NextResponse.json({ error: `A correction reason is required to mark a ${stage.status} stage as visited` }, { status: 400 });
    }

    // A plain visit would leave the baby and the vaccine schedule out.
    if (template.stage_code === 'DELIVERY') {
      return NextResponse.json({
        error: 'Use "Record delivery" on the patient page, so the baby and the vaccine schedule are added too',
      }, { status: 409 });
    }

    const visitDate = actual_visit_date || todayDateOnly();
    const problem = dateProblem('Visit date', visitDate, visitRange(patient, template.type));
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    const previous = { status: stage.status, skip_reason: stage.skip_reason, notes: stage.notes };

    await stage.update({
      status:            'visited',
      skip_reason:       null,
      actual_visit_date: visitDate,
      stage_data:        stage_data || null,
      notes:             notes || next_stage_notes || null,
      recorded_by:       user.id
    });

    const nextStage = await PatientStage.findOne({
      where:   {
        patient_id: id,
        status: { [Op.in]: ['pending', 'notified'] },
        scheduled_date: { [Op.gte]: todayDateOnly() },
      },
      include: [{ model: StageTemplate, as: 'template' }],
      order:   [['scheduled_date', 'ASC'], ['template', 'order_index', 'ASC']]
    });

    if (nextStage && next_stage_notes) {
      await nextStage.update({ notes: next_stage_notes });
    }

    try {
      // Tidying up an old pregnancy visit after the delivery is not news for the patient.
      const isOldPregnancyVisit = Boolean(patient.delivery_date) && template.type === 'pregnancy';
      if (!isOldPregnancyVisit) {
        const appointment = await findNextAppointment(id);
        await sendWhatsApp(patient.whatsapp_number, 'stage_complete', {
          patient_name:  patient.name,
          stage_name:    template.stage_name,
          next_stage:    appointment?.template?.stage_name || 'Journey complete!',
          next_date:     appointment?.scheduled_date       || '',
          hospital_name: patient.Hospital?.name,
        }, patient.id, stage.id, patient.hospital_id);
      }
    } catch (waErr) {
      // Non-fatal — the visit is already recorded; audit/history must still be written.
      console.error('[Visit] WhatsApp notify failed:', waErr.message);
    }

    // Audit log — awaited so the history tab sees it immediately after the mutation.
    await PatientHistory.create({
      patient_id:        patient.id,
      hospital_id:       patient.hospital_id,
      event_type:        'stage_visited',
      event_data:        {
        stage_name:        template.stage_name,
        visit_date:        visitDate,
        notes,
        previous_status:   previous.status,
        stage_id:          stage.id,
        before:            previous, // what undoing the visit puts back
        correction_reason: correction_reason ? String(correction_reason).trim() : null,
      },
      performed_by:      user.id,
      performed_by_role: user.role,
    });

    // In-app notification
    createAppNotif({
      hospital_id:  patient.hospital_id,
      event_type:   'visit_marked',
      title:        `Visit marked: ${template.stage_name}`,
      body:         `${patient.name} — ${template.stage_name} marked as visited by ${user.name || 'staff'}`,
      patient_id:   patient.id,
      patient_name: patient.name,
      actor_id:     user.id,
      actor_name:   user.name || null,
      meta:         { stage_name: template.stage_name },
    });

    return NextResponse.json({ message: 'Stage marked as visited', next_stage: nextStage });
  } catch (err) {
    console.error('Mark visited error:', err);
    return NextResponse.json({ error: 'Failed to mark visited' }, { status: 500 });
  }
}

// DELETE /api/patients/[id]/stages/[stageId]/visit — undo a visit recorded today by mistake
export async function DELETE(request, { params }) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  if (!(await hasPermission(user, 'stages.mark_visit'))) {
    return NextResponse.json({ error: 'Access denied: you do not have permission to change visits' }, { status: 403 });
  }

  try {
    const { id, stageId } = await params;
    const patient = await Patient.findByPk(id);
    if (!patient) return NextResponse.json({ error: 'Patient not found' }, { status: 404 });
    if (patient.hospital_id !== user.hospital_id)
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    if (!(await canAccessPatientAsync(user, patient.patient_type)))
      return NextResponse.json({ error: 'Access denied — patient type mismatch' }, { status: 403 });

    const stage = await PatientStage.findOne({
      where:   { id: stageId, patient_id: id },
      include: [{ model: StageTemplate, as: 'template' }],
    });
    if (!stage) return NextResponse.json({ error: 'Stage not found' }, { status: 404 });
    if (!(await canChangeStageAsync(user, stage.template.type))) {
      return NextResponse.json({ error: 'Access denied — this visit belongs to the other department' }, { status: 403 });
    }

    const recorded = (await PatientHistory.findAll({
      where: {
        patient_id: patient.id,
        event_type: 'stage_visited',
        createdAt:  { [Op.gte]: dayStart(todayDateOnly()) },
      },
      order: [['id', 'DESC']],
    })).find((event) => event.event_data?.stage_id === stage.id);
    if (stage.status !== 'visited' || !recorded) {
      return NextResponse.json({ error: 'Only a visit that was recorded today can be undone' }, { status: 409 });
    }

    const { status, skip_reason, notes } = recorded.event_data.before;
    // The delivery recorded in the meantime has closed the open pregnancy visits.
    if (patient.delivery_date && stage.template.type === 'pregnancy' && ['pending', 'notified'].includes(status)) {
      return NextResponse.json({ error: 'The delivery is recorded, so this visit can no longer be undone' }, { status: 409 });
    }

    const undone = await sequelize.transaction(async (t) => {
      const [changed] = await PatientStage.update({
        status, skip_reason, notes, actual_visit_date: null, stage_data: null, recorded_by: user.id,
      }, { where: { id: stage.id, status: 'visited' }, transaction: t });
      if (!changed) return false;
      await PatientHistory.create({
        patient_id:        patient.id,
        hospital_id:       patient.hospital_id,
        event_type:        'patient_edited',
        event_data:        { visit_undone: stage.template.stage_name, stage_id: stage.id },
        performed_by:      user.id,
        performed_by_role: user.role,
      }, { transaction: t });
      return true;
    });
    if (!undone) return NextResponse.json({ error: 'This visit was already undone' }, { status: 409 });

    return NextResponse.json({ message: 'Visit undone', status });
  } catch (err) {
    console.error('Undo visit error:', err);
    return NextResponse.json({ error: 'Failed to undo the visit' }, { status: 500 });
  }
}
