import { Op } from 'sequelize';
import { StageTemplate, PatientStage } from '../db/models/index.js';
import { addDaysToDateOnly, todayDateOnly } from '../utils/dates.js';

/**
 * Calculate the scheduled date (YYYY-MM-DD) for a stage based on patient data.
 * For pregnancy stages: derives date from EDD (EDD = LMP + 280 days, i.e. week 40).
 * For immunization stages: derives date from child DOB + trigger_value days.
 */
export function calcStageDate(patient, template) {
  if (template.trigger_basis === 'lmp_week' && patient.edd) {
    // EDD is week 40. Stage at week W = EDD - (40 - W) weeks
    const weeksFromEdd = template.trigger_value - 40;
    return addDaysToDateOnly(patient.edd, weeksFromEdd * 7);
  }
  if (template.trigger_basis === 'child_age_days' && patient.child_dob) {
    return addDaysToDateOnly(patient.child_dob, template.trigger_value);
  }
  return null;
}

/**
 * Generate patient_stages rows for a patient.
 * Stages whose scheduled date is already past are skipped (pre-registration) by
 * default. Pass pastStatus: 'missed' when the patient was under care on those
 * dates (e.g. a delivery recorded late), so staff are prompted to record them.
 */
export async function generateStages(patient, type, { transaction, pastStatus = 'skipped' } = {}) {
  const templates = await StageTemplate.findAll({
    where: { type },
    order: [['order_index', 'ASC']],
    ...(transaction ? { transaction } : {}),
  });

  if (!templates.length) return [];

  // Idempotency: never create a second row for the same (patient, template).
  const existing = await PatientStage.findAll({
    where: {
      patient_id: patient.id,
      stage_template_id: { [Op.in]: templates.map((t) => t.id) },
    },
    attributes: ['stage_template_id'],
    ...(transaction ? { transaction } : {}),
  });
  const existingIds = new Set(existing.map((e) => e.stage_template_id));

  const today = todayDateOnly();

  const rows = templates
    .filter((t) => !existingIds.has(t.id))
    .map((t) => {
      const scheduledDate = calcStageDate(patient, t);
      const isPast = scheduledDate ? scheduledDate < today : false;

      return {
        patient_id:        patient.id,
        stage_template_id: t.id,
        scheduled_date:    scheduledDate,
        status:            isPast ? pastStatus : 'pending',
        skip_reason:       isPast && pastStatus === 'skipped' ? 'pre_registration' : null,
      };
    });

  if (rows.length > 0) {
    await PatientStage.bulkCreate(rows, {
      // Protects against concurrent requests racing past the existence check.
      ignoreDuplicates: true,
      ...(transaction ? { transaction } : {}),
    });
  }
  return rows;
}

/**
 * The patient's next open appointment from today on, by date, or null. The expected
 * delivery is not an appointment.
 */
export async function findNextAppointment(patientId) {
  return PatientStage.findOne({
    where: {
      patient_id: patientId,
      status: { [Op.in]: ['pending', 'notified'] },
      scheduled_date: { [Op.gte]: todayDateOnly() },
    },
    include: [{ model: StageTemplate, as: 'template', where: { stage_code: { [Op.ne]: 'DELIVERY' } } }],
    order: [['scheduled_date', 'ASC'], [{ model: StageTemplate, as: 'template' }, 'order_index', 'ASC']],
  });
}

// Skips made by the system because of a date, never by a person.
const SYSTEM_DATE_SKIPS = ['pre_registration', 'date_revised'];

/**
 * Recalculate the stages when the EDD changes.
 * Visited, manually rescheduled and staff-skipped stages are left alone.
 * Stages that were missed, or skipped only because of the previous date, come
 * back to pending when the new date puts them in the future.
 */
export async function recalculateOnEddChange(patient, { transaction } = {}) {
  // The pregnancy schedule is closed once the delivery is recorded.
  if (patient.delivery_date) return;

  const stages = await PatientStage.findAll({
    where: {
      patient_id:      patient.id,
      date_overridden: false,
      [Op.or]: [
        { status: ['pending', 'notified', 'missed'] },
        { status: 'skipped', skip_reason: SYSTEM_DATE_SKIPS },
      ],
    },
    include: [{ model: StageTemplate, as: 'template', where: { type: 'pregnancy' } }],
    transaction,
  });

  const today = todayDateOnly();

  for (const stage of stages) {
    const newDate = calcStageDate(patient, stage.template);
    if (!newDate) continue;

    const dateChanged = newDate !== stage.scheduled_date;
    const isActive = ['pending', 'notified'].includes(stage.status);

    if (newDate >= today) {
      // A new date needs its own reminders, so 'notified' starts over too.
      await stage.update({
        scheduled_date: newDate,
        skip_reason:    null,
        ...(isActive && !dateChanged ? {} : { status: 'pending' }),
      }, { transaction });
    } else if (isActive) {
      await stage.update({
        status:         'skipped',
        skip_reason:    'date_revised',
        scheduled_date: newDate
      }, { transaction });
    } else {
      await stage.update({ scheduled_date: newDate }, { transaction });
    }
  }
}

/**
 * Recalculate the doses when the child's birth date is corrected.
 * Given, manually rescheduled and staff-skipped doses are left alone. Doses that
 * are now past become missed, so staff are prompted to record them; for a child
 * registered later than the dose was due they count as before registration.
 */
export async function recalculateOnDobChange(patient, { transaction } = {}) {
  const stages = await PatientStage.findAll({
    where: {
      patient_id:      patient.id,
      date_overridden: false,
      [Op.or]: [
        { status: ['pending', 'notified', 'missed'] },
        { status: 'skipped', skip_reason: SYSTEM_DATE_SKIPS },
      ],
    },
    include: [{ model: StageTemplate, as: 'template', where: { type: 'immunization' } }],
    transaction,
  });

  const today = todayDateOnly();
  const registeredOn = patient.patient_type === 'immunization'
    ? todayDateOnly('Asia/Kolkata', patient.createdAt)
    : null;

  for (const stage of stages) {
    const newDate = calcStageDate(patient, stage.template);
    if (!newDate || newDate === stage.scheduled_date) continue;

    let next = { status: 'pending', skip_reason: null };
    if (newDate < today) {
      next = registeredOn && newDate < registeredOn
        ? { status: 'skipped', skip_reason: 'pre_registration' }
        : { status: 'missed', skip_reason: null };
    }
    await stage.update({ scheduled_date: newDate, ...next }, { transaction });
  }
}
