import axios from 'axios';
import { Notification, Hospital, Patient } from '../db/models/index.js';
import { isSafeOutboundUrl } from '../utils/outboundUrl.js';

// ── Phone Number Formatter ────────────────────────────────────────────────────
function formatPhone(number) {
  return number.replace(/[^0-9]/g, '');
}

// ── Message Templates ─────────────────────────────────────────────────────────
const templates = {
  reminder_7d: (d) => {
    const hosp = d.hospital_name || 'your hospital';
    return `Dear ${d.patient_name},\n\nThis is a reminder from *${hosp}*. Your upcoming visit for *${d.stage_name}* is scheduled for *${d.scheduled_date}*.\n\nPlease arrive on time for your appointment.\n\nRegards,\n*${hosp}*`;
  },

  reminder_1d: (d) => {
    const hosp = d.hospital_name || 'your hospital';
    return `Dear ${d.patient_name},\n\nThis is a reminder from *${hosp}*. Your appointment for *${d.stage_name}* is scheduled for tomorrow, *${d.scheduled_date}*.\n\nPlease ensure you arrive on time.\n\nRegards,\n*${hosp}*`;
  },

  reminder_today: (d) => {
    const hosp = d.hospital_name || 'your hospital';
    return `Dear ${d.patient_name},\n\nGood morning from *${hosp}*. Your appointment for *${d.stage_name}* is scheduled for today, *${d.scheduled_date}*.\n\nWe look forward to seeing you at the clinic today.\n\nRegards,\n*${hosp}*`;
  },

  stage_complete: (d) => {
    const hosp = d.hospital_name || 'your hospital';
    const nextInfo = d.next_stage && d.next_stage !== 'Journey complete!'
      ? `\nYour next appointment is *${d.next_stage}* on *${d.next_date}*.`
      : '';
    return `Dear ${d.patient_name},\n\n*${hosp}* has recorded your completed visit for *${d.stage_name}*.${nextInfo}\n\nThank you for visiting us.\n\nRegards,\n*${hosp}*`;
  },

  stage_skipped: (d) => {
    const hosp = d.hospital_name || 'your hospital';
    const nextInfo = d.next_stage && d.next_stage !== 'No upcoming appointments'
      ? `\nYour next appointment is *${d.next_stage}* on *${d.next_date}*.`
      : '';
    return `Dear ${d.patient_name},\n\nYour scheduled appointment for *${d.stage_name}* on *${d.scheduled_date}* at *${hosp}* has been marked as skipped by our medical team.\nReason: ${d.reason}${nextInfo}\n\nPlease contact the clinic if you have any questions.\n\nRegards,\n*${hosp}*`;
  },

  stage_rescheduled: (d) => {
    const hosp = d.hospital_name || 'your hospital';
    return `Dear ${d.patient_name},\n\nYour appointment for *${d.stage_name}* at *${hosp}* has been rescheduled.\nNew Date: *${d.new_date}*\nReason: ${d.reason}\n\nPlease contact us if you need any assistance with this schedule change.\n\nRegards,\n*${hosp}*`;
  },

  missed: (d) => {
    const hosp = d.hospital_name || 'your hospital';
    const phoneInfo = d.hospital_phone ? ` at ${d.hospital_phone}` : '';
    return `Dear ${d.patient_name},\n\nWe noticed that you missed your scheduled appointment for *${d.stage_name}* on ${d.scheduled_date} at *${hosp}*.\n\nPlease contact us${phoneInfo} at your earliest convenience to reschedule your visit.\n\nRegards,\n*${hosp}*`;
  },

  edd_updated: (d) => {
    const hosp = d.hospital_name || 'your hospital';
    const basis = { lmp_calculated: 'the date of your last period', ultrasound: 'your ultrasound scan' }[d.source];
    return `Dear ${d.patient_name},\n\nYour Expected Due Date (EDD) has been updated in our records at *${hosp}*.\nNew EDD: *${d.new_edd}*${basis ? ` (based on ${basis})` : ''}\n\nYour upcoming appointment schedule has been adjusted accordingly. Please contact us if you have any questions.\n\nRegards,\n*${hosp}*`;
  },

  delivery_recorded: (d) => {
    const hosp = d.hospital_name || 'your hospital';
    return `Dear ${d.patient_name},\n\nWarm congratulations from *${hosp}* on the birth of *${d.child_name}*.\n\nYour child's first immunization, *${d.first_imm}*, is scheduled for *${d.first_imm_date}*. We will send you a reminder closer to the date.\n\nRegards,\n*${hosp}*`;
  },

  manual: (d) => {
    const hosp = d.hospital_name || 'your hospital';
    if (d.custom_message) {
      return d.custom_message.includes(hosp)
        ? d.custom_message
        : `${d.custom_message}\n\nRegards,\n*${hosp}*`;
    }
    return `Dear ${d.patient_name},\n\nThis is a message from *${hosp}*. Please contact our clinic for further details.\n\nRegards,\n*${hosp}*`;
  },
};

// ── Resolve API credentials and hospital details ──────────────────────────────
// Returns { apiUrl, apiKey, hospitalName, hospitalPhone }. An address and its key are
// only used as a pair: the shared key from .env must never go to a hospital's own address.
async function resolveHospitalInfo(hospitalId) {
  if (hospitalId) {
    try {
      const hospital = await Hospital.findByPk(hospitalId, {
        attributes: ['name', 'phone', 'whatsapp_api_url', 'whatsapp_api_key'],
      });
      if (hospital) {
        const hasOwn = Boolean(hospital.whatsapp_api_url && hospital.whatsapp_api_key);
        return {
          apiUrl: hasOwn ? hospital.whatsapp_api_url : process.env.WHATSAPP_API_URL,
          apiKey: hasOwn ? hospital.whatsapp_api_key : process.env.WHATSAPP_API_KEY,
          hospitalName: hospital.name || null,
          hospitalPhone: hospital.phone || null,
        };
      }
    } catch (_) { /* fall through to env */ }
  }
  return {
    apiUrl: process.env.WHATSAPP_API_URL,
    apiKey: process.env.WHATSAPP_API_KEY,
    hospitalName: null,
    hospitalPhone: null,
  };
}

// ── Core Send Function ────────────────────────────────────────────────────────
const isDev = process.env.NODE_ENV !== 'production';

/**
 * Hand one message to the gateway, a GET request with query params (Rextrox v2):
 *   GET {apiUrl}?apikey={apiKey}&recipient={phone}&text={message}
 * Never throws; `status` is 'sent' only when the gateway accepted the message.
 */
async function deliver({ to, body, type, apiUrl, apiKey, timeout = 12000 }) {
  const recipient = formatPhone(to);
  let status = 'failed';
  let providerMessageId = null;
  let errorMessage = null;

  try {
    if (!apiUrl || !apiKey) {
      throw new Error('WhatsApp API credentials not configured. Please set them in Hospital Settings.');
    }

    // SSRF guard — never let a stored/overridden URL reach internal services.
    if (!(await isSafeOutboundUrl(apiUrl))) {
      throw new Error('WhatsApp API URL is not allowed. It must be a public http(s) endpoint.');
    }

    const response = await axios.get(apiUrl, {
      params: {
        apikey: apiKey,
        recipient,
        text: body,
      },
      timeout,
      validateStatus: () => true,
      // Do not follow redirects: a redirect could bypass the SSRF check.
      maxRedirects: 0,
    });

    if (isDev) {
      console.log(`[WhatsApp] ${response.status} → ${recipient} | type: ${type} | res: ${JSON.stringify(response.data)}`);
    }

    // Only 2xx with valid success indicator is considered sent
    const isSuccess = response.status >= 200 && response.status < 300 && response.data?.success !== false && !response.data?.error;

    if (isSuccess) {
      status = 'sent';
      providerMessageId = response.data?.waMessageId
        || response.data?.id
        || response.data?.message_id
        || response.data?.msgId
        || null;
      if (isDev) {
        console.log(`[WhatsApp] ✅ Sent to ${recipient} | type: ${type} | msgId: ${providerMessageId}`);
      }
    } else {
      // Failed response (5xx, 4xx, or explicit success: false)
      let rawMsg = response.data?.message || response.data?.error || response.data?.msg;
      if (typeof rawMsg !== 'string') {
        rawMsg = typeof response.data === 'string' ? response.data : `Gateway returned status ${response.status}`;
      }

      if (rawMsg.includes('detached Frame')) {
        errorMessage = `WhatsApp session disconnected on the gateway. Please re-scan the QR code or reconnect your WhatsApp session on the API provider dashboard.`;
      } else if (rawMsg.includes('Invalid API Key') || rawMsg.includes('Unauthorized')) {
        errorMessage = 'Invalid API Key. Please verify your credentials.';
      } else {
        errorMessage = rawMsg || `Gateway error (${response.status})`;
      }
      console.error(`[WhatsApp] ❌ Failed (${response.status}): ${errorMessage} | type: ${type}`);
    }

  } catch (err) {
    if (err.code === 'ETIMEDOUT' || err.code === 'ECONNABORTED') {
      errorMessage = 'WhatsApp gateway timed out. The service took too long to respond.';
      console.error(`[WhatsApp] ❌ Timeout error: ${errorMessage}`);
    } else {
      const errMsg = err.code === 'ENOTFOUND'
        ? `DNS Error: Cannot reach '${apiUrl}'`
        : err.code === 'ECONNREFUSED'
          ? `Connection refused at '${apiUrl}'`
          : err.message;
      console.error(`[WhatsApp] ❌ Network error | type: ${type} | ${errMsg}`);
      errorMessage = errMsg;
    }
    // Note: status remains 'failed'
  }

  return { status, providerMessageId, errorMessage };
}

/** Send a message from a template to a patient and log it under Notifications. */
export async function sendWhatsApp(to, templateKey, data = {}, patientId = null, stageId = null, hospitalId = null, overrideCredentials = null, actor = null) {
  if (patientId) {
    const patient = await Patient.findByPk(patientId, { attributes: ['hospital_id', 'status'] });
    hospitalId = hospitalId || patient?.hospital_id || null;
    // A deactivated patient gets nothing by itself, only what staff write to them.
    if (patient?.status === 'inactive' && templateKey !== 'manual') {
      return { success: false, error: 'This patient is deactivated', providerMessageId: null };
    }
  }

  const hospitalInfo = await resolveHospitalInfo(hospitalId);

  // Guarantee hospital_name and hospital_phone in data if not explicitly provided
  const enrichedData = {
    ...data,
    hospital_name: data?.hospital_name || hospitalInfo.hospitalName || 'your hospital',
    hospital_phone: data?.hospital_phone || hospitalInfo.hospitalPhone || '',
  };

  const body = templates[templateKey]?.(enrichedData) ?? enrichedData.custom_message ?? '';

  const { apiUrl, apiKey } = overrideCredentials?.apiUrl && overrideCredentials?.apiKey
    ? overrideCredentials
    : hospitalInfo;

  const { status, providerMessageId, errorMessage } = await deliver({ to, body, type: templateKey, apiUrl, apiKey });

  // Always log to DB if patientId is provided
  if (patientId) {
    try {
      await Notification.create({
        patient_id: patientId,
        patient_stage_id: stageId || null,
        type: templateKey,
        whatsapp_number: to,
        message_body: body,
        scheduled_date: /^\d{4}-\d{2}-\d{2}$/.test(enrichedData.scheduled_date || '') ? enrichedData.scheduled_date : null,
        status,
        provider_message_id: providerMessageId,
        sent_at: new Date(),
        sent_by: actor?.id || null,
        sent_by_name: actor?.name || null,
      });
    } catch (dbErr) {
      console.error('[WhatsApp] ❌ Failed to log notification:', dbErr.message);
    }
  }

  return { success: status === 'sent', error: errorMessage, providerMessageId };
}

/**
 * Send a logged message again, to the number given, and update its row. A message
 * that arrived before stays 'sent' when the second try fails.
 */
export async function resendNotification(notification, { to, hospitalId, actor = null, timeout }) {
  const { apiUrl, apiKey } = await resolveHospitalInfo(hospitalId);
  const { status, providerMessageId, errorMessage } = await deliver({
    to, body: notification.message_body, type: notification.type, apiUrl, apiKey, timeout,
  });
  const success = status === 'sent';

  if (success || ['failed', 'pending'].includes(notification.status)) {
    await notification.update({
      status,
      whatsapp_number: to,
      ...(success ? { sent_at: new Date(), provider_message_id: providerMessageId } : {}),
      ...(actor ? { sent_by: actor.id, sent_by_name: actor.name || null } : {}),
    });
  }
  return { success, error: errorMessage };
}

// ── Test Connection ───────────────────────────────────────────────────────────
export async function testConnection(testNumber, hospitalId = null, overrideCredentials = null) {
  if (isDev) console.log('[WhatsApp] Running connection test...');
  try {
    let hospName = 'TiniTraker';
    if (hospitalId) {
      try {
        const hosp = await Hospital.findByPk(hospitalId, { attributes: ['name'] });
        if (hosp?.name) hospName = hosp.name;
      } catch (_) {}
    }
    const result = await sendWhatsApp(
      testNumber,
      'manual',
      {
        custom_message: `Test message from *${hospName}*. Your WhatsApp integration is connected and functioning properly.`,
        hospital_name: hospName
      },
      null, null, hospitalId, overrideCredentials
    );
    if (result.success) {
      return { ok: true, error: null, providerMessageId: result.providerMessageId };
    } else {
      return { ok: false, error: result.error || 'Gateway returned failure' };
    }
  } catch (err) {
    return { ok: false, error: err._friendlyMessage || err.message };
  }
}
