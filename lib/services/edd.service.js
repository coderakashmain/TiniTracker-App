import { sequelize, PatientHistory } from '../db/models/index.js';
import { recalculateOnEddChange } from './stage.service.js';
import { sendWhatsApp } from './whatsapp.service.js';
import { createAppNotif } from './appNotif.service.js';
import { addDaysToDateOnly } from '../utils/dates.js';
import { dateProblem, eddRange, lmpRange } from '../utils/patientRules.js';

const VALID_EDD_SOURCES = new Set(['lmp_calculated', 'direct_entry', 'ultrasound']);

function refuse(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

/**
 * Single authoritative path for changing EDD/LMP, in three steps so a caller can
 * save it together with other changes:
 *   planEddUpdate  — checks the input and works out the new values, writes nothing
 *   saveEddUpdate  — patient, timeline and audit entry, inside one transaction
 *   notifyEddUpdate — patient message and in-app notice, after the commit
 *
 * Only values that change are checked, so an old record can still be corrected.
 * planEddUpdate returns null when nothing changes, and throws an error with a
 * status when the input is refused.
 */
export function planEddUpdate(patient, { edd, edd_source, lmp_date, ultrasound_scan_date }) {
  const current = {
    edd:                  patient.edd || null,
    lmp_date:             patient.lmp_date || null,
    ultrasound_scan_date: patient.ultrasound_scan_date || null,
    edd_source:           patient.edd_source || 'direct_entry',
  };
  // undefined keeps the current value; null or '' clears it.
  const pick = (value, now) => (value === undefined ? now : (value || null));
  const next = {
    edd:                  pick(edd, current.edd),
    lmp_date:             pick(lmp_date, current.lmp_date),
    ultrasound_scan_date: pick(ultrasound_scan_date, current.ultrasound_scan_date),
    edd_source:           edd_source || current.edd_source,
  };
  if (!VALID_EDD_SOURCES.has(next.edd_source)) {
    refuse('edd_source must be lmp_calculated, direct_entry, or ultrasound');
  }

  const lmpChanged = next.lmp_date !== current.lmp_date;
  const sourceChanged = next.edd_source !== current.edd_source;

  if (lmpChanged && next.lmp_date) {
    const problem = dateProblem('LMP date', next.lmp_date, lmpRange());
    if (problem) refuse(problem);
  }
  if (next.ultrasound_scan_date && next.ultrasound_scan_date !== current.ultrasound_scan_date) {
    const problem = dateProblem('Ultrasound scan date', next.ultrasound_scan_date, lmpRange());
    if (problem) refuse(problem);
  }

  // LMP is the source of truth for lmp_calculated pregnancies.
  if (next.edd_source === 'lmp_calculated') {
    if (!next.lmp_date && (lmpChanged || sourceChanged)) {
      refuse('The due date is calculated from the LMP date, so the LMP date is required');
    }
    if (next.lmp_date && (lmpChanged || (sourceChanged && next.edd === current.edd))) {
      next.edd = addDaysToDateOnly(next.lmp_date, 280);
    }
  }

  if (!next.edd) refuse('Due date (EDD) is required');

  const eddChanged = next.edd !== current.edd;
  if (eddChanged) {
    const problem = dateProblem('Due date', next.edd, eddRange());
    if (problem) refuse(problem);
  }

  const changed = Object.keys(next).filter((key) => next[key] !== current[key]);
  if (!changed.length) return null;

  if (patient.delivery_date) {
    refuse('The due date cannot be changed after the delivery is recorded', 409);
  }
  return { previous: current, next, eddChanged };
}

export async function saveEddUpdate({ patient, user, plan, reason, transaction }) {
  const { previous, next, eddChanged } = plan;

  await patient.update({ ...next, edd_last_updated: new Date() }, { transaction });
  if (eddChanged) await recalculateOnEddChange(patient, { transaction });

  await PatientHistory.create({
    patient_id:        patient.id,
    hospital_id:       patient.hospital_id,
    event_type:        'edd_updated',
    event_data: {
      old_edd: previous.edd,
      new_edd: next.edd,
      old_lmp: previous.lmp_date,
      new_lmp: next.lmp_date,
      source:  next.edd_source,
      reason:  cleanReason(reason),
    },
    performed_by:      user.id,
    performed_by_role: user.role,
  }, { transaction });

  return {
    previous_edd: previous.edd,
    edd:          next.edd,
    lmp_date:     next.lmp_date,
    source:       next.edd_source,
    reason:       cleanReason(reason),
  };
}

export async function notifyEddUpdate({ patient, user, plan, reason }) {
  const { previous, next, eddChanged } = plan;
  // The patient only hears about it when their due date really moved.
  if (!eddChanged) return;

  try {
    await sendWhatsApp(patient.whatsapp_number, 'edd_updated', {
      patient_name:  patient.name,
      new_edd:       next.edd,
      source:        next.edd_source,
      hospital_name: patient.Hospital?.name,
    }, patient.id, null, patient.hospital_id);
  } catch (waErr) {
    console.error('[EDD] WhatsApp notify failed:', waErr.message);
  }

  createAppNotif({
    hospital_id:  patient.hospital_id,
    event_type:   'edd_updated',
    title:        `EDD updated: ${patient.name}`,
    body:         `Expected delivery date updated to ${next.edd} by ${user.name || 'staff'}${reason && String(reason).trim() ? ` (reason: ${String(reason).trim()})` : ''}`,
    patient_id:   patient.id,
    patient_name: patient.name,
    actor_id:     user.id,
    actor_name:   user.name || null,
    meta:         { old_edd: previous.edd, new_edd: next.edd, source: next.edd_source, reason: cleanReason(reason) },
  });
}

function cleanReason(reason) {
  return (reason && String(reason).trim()) || 'not_specified';
}

/** The three steps for a change of only the EDD/LMP. Returns null when nothing changes. */
export async function applyEddUpdate({ patient, user, reason, ...values }) {
  const plan = planEddUpdate(patient, values);
  if (!plan) return null;
  const result = await sequelize.transaction((transaction) => (
    saveEddUpdate({ patient, user, plan, reason, transaction })
  ));
  await notifyEddUpdate({ patient, user, plan, reason });
  return result;
}
