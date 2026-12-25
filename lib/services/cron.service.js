import cron from 'node-cron';
import { Op } from 'sequelize';
import { addDays, format, parseISO } from 'date-fns';
import {
  PatientStage,
  Patient,
  StageTemplate,
  Hospital,
  SystemConfig,
  Notification,
} from '../db/models/index.js';
import { sendWhatsApp } from './whatsapp.service.js';
import { hasLivePlan } from '../utils/subscriptions.js';

// Documented fallback used only when a hospital has no timezone configured.
export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

/** Return the wall-clock date/time parts for a timezone. */
function getZonedParts(date, timeZone = DEFAULT_TIMEZONE) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);

    const map = {};
    for (const p of parts) map[p.type] = p.value;

    // Some ICU builds emit "24" for midnight.
    const hour = map.hour === '24' ? '00' : map.hour;

    return {
      dateStr: `${map.year}-${map.month}-${map.day}`,
      hh: hour,
      mm: map.minute,
    };
  } catch {
    // Invalid timezone: fall back to server local time.
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');
    return { dateStr: `${y}-${m}-${d}`, hh, mm };
  }
}

async function hasExistingNotification(patientId, stageId, type, scheduledDate) {
  // Only a non-failed delivery suppresses a retry. Failed attempts are allowed
  // to retry, but successful duplicate reminders are always prevented.
  // A rescheduled visit has a new date, so it gets its own reminders. Rows from
  // before the scheduled_date column existed carry the date in the message.
  const existing = await Notification.findOne({
    where: {
      patient_id: patientId,
      patient_stage_id: stageId,
      type,
      status: { [Op.in]: ['pending', 'sent', 'delivered', 'read'] },
      [Op.or]: [
        { scheduled_date: scheduledDate },
        { scheduled_date: null, message_body: { [Op.like]: `%${scheduledDate}%` } },
      ],
    },
    attributes: ['id'],
  });
  return Boolean(existing);
}

// ── Helpers ───────────────────────────────────────────────────────────────────

// The delivery is an expected date, not an appointment: nobody is reminded of it
// or told they missed it. It stays open until the delivery is recorded.
const APPOINTMENTS_ONLY = { stage_code: { [Op.ne]: 'DELIVERY' } };

/** May this hospital's daily messages go out? Not while it is blocked or has no live plan. */
async function canSendDaily(hospitalId) {
  const hospital = await Hospital.findByPk(hospitalId, { attributes: ['id', 'is_blocked'] });
  return Boolean(hospital && !hospital.is_blocked && (await hasLivePlan(hospitalId)));
}

async function sendRemindersForDaysAhead(daysAhead, type, hospitalId, todayStr) {
  const targetDate = format(addDays(parseISO(todayStr), daysAhead), 'yyyy-MM-dd');

  const patientWhere = { status: 'active' };
  if (hospitalId) patientWhere.hospital_id = hospitalId;

  const stages = await PatientStage.findAll({
    where: {
      status: { [Op.in]: ['pending', 'notified'] },
      scheduled_date: targetDate,
    },
    include: [
      { model: StageTemplate, as: 'template', where: APPOINTMENTS_ONLY, required: true },
      {
        model: Patient,
        where: patientWhere,
        required: true,
        include: [{ model: Hospital, attributes: ['name', 'phone'] }],
      },
    ],
  });

  let processed = 0;
  let skipped = 0;
  let failed = 0;

  for (const stage of stages) {
    const patient = stage.Patient;
    if (!patient) continue;

    if (await hasExistingNotification(patient.id, stage.id, type, stage.scheduled_date)) {
      skipped++;
      continue;
    }

    const result = await sendWhatsApp(
      patient.whatsapp_number,
      type,
      {
        patient_name:   patient.name,
        stage_name:     stage.template.stage_name,
        scheduled_date: stage.scheduled_date,
        hospital_name:  patient.Hospital?.name,
        hospital_phone: patient.Hospital?.phone,
      },
      patient.id,
      stage.id,
      patient.hospital_id
    );

    // Only a confirmed gateway success advances the stage.
    if (result.success) {
      await stage.update({ status: 'notified' });
      processed++;
    } else {
      failed++;
    }
  }

  console.log(
    `[CRON] ${type}${hospitalId ? ` (Hospital ${hospitalId})` : ''}: ` +
    `sent ${processed}, skipped ${skipped}, failed ${failed}`
  );
  return { processed, failed };
}

async function flagMissed(hospitalId, todayStr) {
  const patientWhere = { status: 'active' };
  if (hospitalId) patientWhere.hospital_id = hospitalId;

  // Catch up ALL overdue stages, not just yesterday's.
  const missed = await PatientStage.findAll({
    where: {
      status: { [Op.in]: ['pending', 'notified'] },
      scheduled_date: { [Op.lt]: todayStr },
    },
    include: [
      { model: StageTemplate, as: 'template', where: APPOINTMENTS_ONLY, required: true },
      {
        model: Patient,
        where: patientWhere,
        required: true,
        include: [{ model: Hospital, attributes: ['name', 'phone'] }],
      },
    ],
  });

  let flagged = 0;
  let failed = 0;

  for (const stage of missed) {
    const patient = stage.Patient;
    if (!patient) continue;

    await stage.update({ status: 'missed' });

    const result = await sendWhatsApp(
      patient.whatsapp_number,
      'missed',
      {
        patient_name:   patient.name,
        stage_name:     stage.template.stage_name,
        scheduled_date: stage.scheduled_date,
        hospital_phone: patient.Hospital?.phone || '',
        hospital_name:  patient.Hospital?.name,
      },
      patient.id,
      stage.id,
      patient.hospital_id
    );

    if (!result.success) failed++;
    flagged++;
  }

  console.log(`[CRON] flagMissed${hospitalId ? ` (Hospital ${hospitalId})` : ''}: ${flagged} stages marked, ${failed} messages failed`);
  return { processed: flagged, failed };
}

// ── Exports for manual or scheduled trigger ──────────────────────────────────
export const runDailyJob = async (hospitalId = null, { timezone } = {}) => {
  let config = null;
  if (hospitalId) {
    config = await SystemConfig.findOne({ where: { hospital_id: hospitalId } });
  }

  const zone = timezone || config?.timezone || DEFAULT_TIMEZONE;
  const { dateStr: todayStr } = getZonedParts(new Date(), zone);

  console.log(
    `[CRON] Running daily notification job${hospitalId ? ` for hospital ${hospitalId}` : ''} ` +
    `(timezone ${zone}, date ${todayStr})...`
  );

  const none = { processed: 0, failed: 0 };
  let r7 = none, r1 = none, r0 = none, mis = none;

  if (!config || config.reminder_7d_enabled) {
    r7 = await sendRemindersForDaysAhead(7, 'reminder_7d', hospitalId, todayStr);
  }
  if (!config || config.reminder_1d_enabled) {
    r1 = await sendRemindersForDaysAhead(1, 'reminder_1d', hospitalId, todayStr);
  }
  if (!config || config.reminder_today_enabled) {
    r0 = await sendRemindersForDaysAhead(0, 'reminder_today', hospitalId, todayStr);
  }
  if (!config || config.missed_flag_enabled) {
    mis = await flagMissed(hospitalId, todayStr);
  }

  return {
    reminder_7d:    r7.processed,
    reminder_1d:    r1.processed,
    reminder_today: r0.processed,
    missed:         mis.processed,
    failed:         r7.failed + r1.failed + r0.failed + mis.failed, // messages that did not go out
    timezone:       zone,
    date:           todayStr,
  };
};

// A run that was missed because the server was down is made up for until this
// time; later in the evening patients should not get messages any more.
const CATCH_UP_UNTIL = '21:00';
const RETRY_AFTER_MS = 10 * 60 * 1000;

/** Is it time for this hospital's daily run? Expects that it has not run today. */
export function isBatchDue(cfg, now = new Date()) {
  const zone = cfg.timezone || DEFAULT_TIMEZONE;
  const runAt = (cfg.batch_cron_time || '08:00').trim();
  const { dateStr, hh, mm } = getZonedParts(now, zone);
  const time = `${hh}:${mm}`;
  if (time === runAt) return true;
  if (time < runAt || time >= CATCH_UP_UNTIL) return false;

  // A new hospital, or a time changed or switched on after today's run time,
  // starts tomorrow as chosen.
  const changed = getZonedParts(new Date(cfg.updatedAt), zone);
  if (changed.dateStr === dateStr && `${changed.hh}:${changed.mm}` >= runAt) return false;

  // After a failed run, wait a little before trying again.
  return !cfg.last_batch_run_at || now - new Date(cfg.last_batch_run_at) >= RETRY_AFTER_MS;
}

// ── Register dynamic cron check: runs every minute to evaluate hospital schedules ────
export function registerCronJobs() {
  cron.schedule('* * * * *', async () => {
    try {
      const now = new Date();

      const configs = await SystemConfig.findAll({
        where: { batch_auto_run: true },
      });

      for (const cfg of configs) {
        const zone = cfg.timezone || DEFAULT_TIMEZONE;
        const { dateStr, hh, mm } = getZonedParts(now, zone);

        if (cfg.last_batch_run_date === dateStr) continue;
        if (!isBatchDue(cfg, now)) continue;
        // The day stays unclaimed, so a plan renewed today still gets today's run.
        if (!(await canSendDaily(cfg.hospital_id))) continue;

        // Atomic DB claim: only one instance can move the date marker. `silent`
        // keeps updatedAt as the time somebody changed the settings.
        const [affected] = await SystemConfig.update(
          { last_batch_run_date: dateStr, last_batch_run_at: new Date() },
          {
            silent: true,
            where: {
              id: cfg.id,
              [Op.or]: [
                { last_batch_run_date: null },
                { last_batch_run_date: { [Op.ne]: dateStr } },
              ],
            },
          }
        );

        if (!affected) continue;

        console.log(`⏰ [CRON MATCH] Running scheduled batch for hospital ${cfg.hospital_id} at ${hh}:${mm} (${zone})`);

        runDailyJob(cfg.hospital_id, { timezone: zone }).catch(async (err) => {
          console.error(`❌ Scheduled batch job failed for hospital ${cfg.hospital_id}:`, err);
          // Allow another try later today after a failed run.
          await SystemConfig.update(
            { last_batch_run_date: null },
            { where: { id: cfg.id }, silent: true }
          ).catch(() => {});
        });
      }
    } catch (err) {
      console.error('Error in dynamic cron checker:', err.message);
    }
  });

  console.log('✅ Dynamic cron runner registered (timezone-aware, DB-backed last run)');
}
