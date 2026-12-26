import { NextResponse } from 'next/server';
import { Op } from 'sequelize';
import { withAuth } from '@/lib/middleware/withAuth';
import { Role, User } from '@/lib/db/models/index';
import { DEFAULT_ROLES, careScope, hasPermission, scopePatientTypes } from '@/lib/utils/rbac';
import { historyInScopeSql, messagesInScopeSql } from '@/lib/services/careScope.service';
import { between, historySource, pageEvents, source, unsavedVisitSources } from '@/lib/services/eventLog.service';
import { dayEnd, dayStart } from '@/lib/utils/dates';
import { formatSkipReason } from '@/lib/utils/skipReasons';
import { parsePagination } from '@/lib/utils/validation';

const NOTIFICATION_STATUS_LABELS = {
  pending:   '⏳ Pending',
  sent:      '✅ Sent',
  delivered: '📬 Delivered',
  read:      '👁️ Read',
  failed:    '❌ Failed',
};

// Changes to the patient's own record, as saved in PatientHistory.
const PATIENT_EVENTS = ['edd_updated', 'patient_edited', 'hospital_transferred', 'patient_status_changed'];
const VISIT_EVENTS = ['stage_visited', 'stage_skipped', 'stage_rescheduled'];

// The fixed words shown for each kind, so that they can be searched too.
const PHRASES = {
  mother_registered:      'Mother Registered New mother registered for antenatal care',
  child_registered:       'Child Registered New child registered for immunization',
  delivery_recorded:      'Delivery Recorded Deliveries',
  stage_visited:          'Visit Completed marked as visited',
  stage_skipped:          'Stage Skipped',
  stage_rescheduled:      'Rescheduled moved',
  edd_updated:            'EDD Updated from to',
  patient_edited:         'Patient Edited details updated visit undone recorded by mistake',
  hospital_transferred:   'Hospital Transfer Patient transferred',
  patient_status_changed: 'Status Changed Patient deactivated activated again marked as completed',
  message_missed:         'Missed Visit',
};

// Messages have types with the same names as events, such as stage_skipped.
const MESSAGE = 'message_';

const reasonText = (reason) => (reason ? ` — "${reason}"` : '');

function describe(event) {
  const d = event.data;
  const visit = d.stage_name || 'Appointment';
  switch (event.subtype) {
    case 'child_registered':  return 'New child registered for immunization';
    case 'mother_registered': return 'New mother registered for antenatal care';
    case 'delivery_recorded':
      return `Delivery recorded${d.child_name ? ` — Child: ${d.child_name}` : ''}${d.delivery_mode ? ` (${d.delivery_mode})` : ''}`;
    case 'stage_visited': return `${visit} marked as visited`;
    case 'stage_skipped': return `${visit} skipped${reasonText(d.reason && formatSkipReason(d.reason))}`;
    case 'stage_rescheduled': {
      if (d.reset) return `${visit} moved back to its normal date, ${d.new_date}`;
      const others = d.cascaded ? `, with ${d.cascaded} later visit${d.cascaded === 1 ? '' : 's'}` : '';
      return `${visit} rescheduled${d.old_date ? ` from ${d.old_date}` : ''} to ${d.new_date}${others}${reasonText(d.reason)}`;
    }
    case 'edd_updated':
      return `EDD updated from ${d.old_edd || '—'} to ${d.new_edd || '—'}${d.source ? ` (${d.source})` : ''}${reasonText(d.reason)}`;
    case 'patient_edited': {
      if (d.visit_undone) return `Visit undone, it was recorded by mistake: ${d.visit_undone}`;
      const fields = Array.isArray(d.fields_changed) ? d.fields_changed.join(', ') : 'details';
      return `Patient details updated: ${fields}${reasonText(d.reason)}`;
    }
    case 'hospital_transferred':
      return `Patient transferred from ${d.from_hospital_name || `hospital #${d.from_hospital_id}`} to ${d.to_hospital_name || `#${d.to_hospital_id}`}`;
    case 'patient_status_changed': {
      const did = { active: 'Patient activated again', inactive: 'Patient deactivated', completed: 'Patient marked as completed' };
      return `${did[d.new_status] || `Patient status changed to ${d.new_status}`}${reasonText(d.reason !== 'not_specified' && d.reason)}`;
    }
    default:
      return `WhatsApp ${event.subtype.slice(MESSAGE.length).replace(/_/g, ' ')} — ${NOTIFICATION_STATUS_LABELS[d.status] || d.status}`;
  }
}

const TAB_OF = {
  reg: 'registration', del: 'delivery', ph: 'patient', notif: 'notification',
};

/** "Asha (Staff)" for each user id in the list. */
async function actorNames(ids, hospitalId) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const [users, roles] = await Promise.all([
    User.findAll({ where: { id: { [Op.in]: unique } }, attributes: ['id', 'name', 'role'] }),
    Role.findAll({ where: { hospital_id: hospitalId, is_system: false }, attributes: ['key', 'name'] }),
  ]);
  const roleNames = new Map([...DEFAULT_ROLES, ...roles].map((r) => [r.key, r.name]));
  return new Map(users.map((u) => [u.id, `${u.name} (${roleNames.get(u.role) || u.role})`]));
}

// GET /api/activity?page=&limit=&type=&from=&to=&search=
export async function GET(request) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  if (!(await hasPermission(user, 'activity.view'))) {
    return NextResponse.json({ error: 'Access denied: you do not have permission to view activity logs' }, { status: 403 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const { page, limit, offset } = parsePagination(searchParams, 20, 50);
    const type = searchParams.get('type') || 'all';
    const from = searchParams.get('from'); // YYYY-MM-DD
    const to   = searchParams.get('to');   // YYYY-MM-DD

    // Doctors only see their own department's patients, visits and messages.
    const scope = await careScope(user);
    const types = scopePatientTypes(scope);
    const patients = ['p.hospital_id = :hospital', types && 'p.patient_type IN (:types)'];
    const dates = (column) => between(column, from, to);
    const history = (kind, events) => historySource(kind, events, [
      ...patients, ...dates('`PatientHistory`.createdAt'), historyInScopeSql(scope),
    ]);

    const sources = {
      registration: () => [source('reg', {
        id: 'p.id',
        at: 'p.createdAt',
        subtype: "IF(p.patient_type = 'immunization', 'child_registered', 'mother_registered')",
        patient_id: 'p.id',
        patient_name: 'p.name',
        actor_id: 'p.registered_by',
        words: ['p.name', 'p.child_name', 'u.name'],
      }, 'patients p LEFT JOIN users u ON u.id = p.registered_by', [...patients, ...dates('p.createdAt')])],
      // The person is who recorded the delivery, not who registered the patient.
      delivery: () => [history('del', ['delivery_recorded'])],
      patient:  () => [history('ph', PATIENT_EVENTS)],
      stage:    () => [
        history('visit', VISIT_EVENTS),
        ...unsavedVisitSources([...patients, scope && 'st.type = :scope'], { between: dates }),
      ],
      notification: () => [source('notif', {
        id: '`Notification`.id',
        at: 'COALESCE(`Notification`.sent_at, `Notification`.createdAt)',
        subtype: `CONCAT('${MESSAGE}', \`Notification\`.type)`,
        patient_id: 'p.id',
        patient_name: 'p.name',
        actor_name: '`Notification`.sent_by_name',
        data: "JSON_OBJECT('status', `Notification`.status)",
        words: ['p.name', 'p.child_name', "COALESCE(`Notification`.sent_by_name, 'System (Auto)')", "'WhatsApp Message'", "REPLACE(`Notification`.type, '_', ' ')", '`Notification`.status'],
      }, 'notifications `Notification` JOIN patients p ON p.id = `Notification`.patient_id', [
        ...patients, ...dates('COALESCE(`Notification`.sent_at, `Notification`.createdAt)'), messagesInScopeSql(scope),
      ])],
    };
    const chosen = sources[type] ? [sources[type]] : Object.values(sources);

    const { total, rows } = await pageEvents(chosen.flatMap((build) => build()), {
      replacements: {
        hospital: user.hospital_id,
        scope: scope || '',
        types: types || [''],
        from: from ? dayStart(from) : '',
        to: to ? dayEnd(to) : '',
      },
      search: searchParams.get('search'),
      labels: { subtype: PHRASES },
      limit,
      offset,
    });

    const actors = await actorNames(rows.map((r) => r.actor_id), user.hospital_id);
    const logs = rows.map((event) => ({
      id:          `${event.kind}-${event.id}`,
      type:        TAB_OF[event.kind] || 'stage',
      subtype:     event.kind === 'notif' ? event.subtype.slice(MESSAGE.length) : event.subtype,
      description: describe(event),
      patient:     event.patient_name || '—',
      patientId:   event.patient_id,
      performedBy: event.kind === 'notif'
        ? event.actor_name || 'System (Auto)'
        : actors.get(event.actor_id) || (event.kind === 'rsch' ? null : 'System'),
      time:        event.at,
    }));

    return NextResponse.json({ total, page, limit, pages: Math.ceil(total / limit), logs });
  } catch (err) {
    console.error('Activity log error:', err);
    return NextResponse.json({ error: 'Failed to fetch activity logs' }, { status: 500 });
  }
}
