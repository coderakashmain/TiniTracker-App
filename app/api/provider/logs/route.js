import { NextResponse } from 'next/server';
import { Op } from 'sequelize';
import { withProviderAuth } from '@/lib/middleware/withProviderAuth';
import { between, historySource, pageEvents, source, unsavedVisitSources } from '@/lib/services/eventLog.service';
import { dayEnd, dayStart } from '@/lib/utils/dates';
import { isRupeePayment } from '@/lib/utils/payments';
import { parsePagination } from '@/lib/utils/validation';
import { Hospital, ProviderAdmin, User } from '@/lib/db/models/index';

const EXPORT_MAX_ROWS = 20000;

// The fixed words shown for each kind, so that they can be searched too.
const PHRASES = {
  hospital_created:     'Hospital onboarded into system',
  subscription_created: 'Subscription activated until',
  payment_received:     'Payment recorded via',
  child_registered:     'Patient registered for immunization tracking',
  mother_registered:    'Patient registered for antenatal care',
  stage_visited:        'Visit completed for patient',
  stage_skipped:        'Visit skipped for patient',
};

const TYPE_OF = { hosp: 'hospital', sub: 'subscription', pay: 'payment', pat: 'registration' };

function describe({ subtype, data: d, patient_name: patient }, hospital) {
  const visit = d.stage_name || 'Care Stage';
  switch (subtype) {
    case 'hospital_created':     return `Hospital "${hospital}" onboarded into system`;
    case 'subscription_created': return `Subscription activated: ${d.plan?.replace('_', ' ')} until ${d.ends_at}`;
    case 'payment_received':
      return `Payment recorded: ${isRupeePayment(d) ? '₹' : `${d.currency} `}${Number(d.amount).toLocaleString('en-IN')} via ${d.method || 'UPI'}`;
    case 'child_registered':  return `Patient "${patient}" registered for immunization tracking`;
    case 'mother_registered': return `Patient "${patient}" registered for antenatal care`;
    case 'stage_visited':     return `${visit} completed for patient "${patient}"`;
    default:                  return `${visit} skipped for patient "${patient}"`;
  }
}

async function peopleById(Model, ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const rows = await Model.findAll({ where: { id: { [Op.in]: unique } }, attributes: ['id', 'name', 'role'] });
  return new Map(rows.map((row) => [row.id, { id: row.id, name: row.name, role: row.role }]));
}

// GET /api/provider/logs — cross-hospital audit activity trail.
// The screen reads pages; the CSV download (export=1) reads everything at once.
export async function GET(request) {
  const { errorResponse } = await withProviderAuth(request);
  if (errorResponse) return errorResponse;

  try {
    const { searchParams } = new URL(request.url);
    const maxRows = searchParams.get('export') === '1' ? EXPORT_MAX_ROWS : 100;
    const { page, limit, offset } = parsePagination(searchParams, 30, maxRows);
    const type = searchParams.get('type') || 'all';
    const fromDate = searchParams.get('from_date');
    const toDate = searchParams.get('to_date');
    const hospitalId = searchParams.get('hospital_id');
    const oneHospital = hospitalId && hospitalId !== 'ALL';

    const dates = (column) => between(column, fromDate, toDate);
    const where = (table) => [oneHospital && `${table}.hospital_id = :hospital`, ...dates(`${table}.createdAt`)];

    const sources = {
      hospital: () => [source('hosp', {
        id: 'h.id',
        at: 'h.createdAt',
        subtype: "'hospital_created'",
        hospital_id: 'h.id',
      }, 'hospitals h', [oneHospital && 'h.id = :hospital', ...dates('h.createdAt')])],
      subscription: () => [source('sub', {
        id: 's.id',
        at: 's.createdAt',
        subtype: "'subscription_created'",
        hospital_id: 's.hospital_id',
        actor_id: 's.created_by',
        data: "JSON_OBJECT('plan', s.plan, 'ends_at', DATE_FORMAT(s.ends_at, '%Y-%m-%d'))",
        words: ['a.name', "REPLACE(s.plan, '_', ' ')", "DATE_FORMAT(s.ends_at, '%Y-%m-%d')"],
      }, 'subscriptions s LEFT JOIN provider_admins a ON a.id = s.created_by', where('s'))],
      payment: () => [source('pay', {
        id: 'pay.id',
        at: 'pay.createdAt',
        subtype: "'payment_received'",
        hospital_id: 'pay.hospital_id',
        actor_id: 'pay.recorded_by',
        data: "JSON_OBJECT('amount', pay.amount, 'currency', pay.currency, 'method', pay.method)",
        words: ['a.name', 'pay.amount', "CONCAT('₹', FORMAT(pay.amount, 0, 'en_IN'))", 'pay.currency', "COALESCE(pay.method, 'UPI')"],
      }, 'payments pay LEFT JOIN provider_admins a ON a.id = pay.recorded_by', where('pay'))],
      registration: () => [source('pat', {
        id: 'p.id',
        at: 'p.createdAt',
        subtype: "IF(p.patient_type = 'immunization', 'child_registered', 'mother_registered')",
        hospital_id: 'p.hospital_id',
        patient_id: 'p.id',
        patient_name: 'p.name',
        actor_id: 'p.registered_by',
        words: ['p.name', 'u.name'],
      }, 'patients p LEFT JOIN users u ON u.id = p.registered_by', where('p'))],
      stage: () => {
        const patients = [oneHospital && 'p.hospital_id = :hospital'];
        return [
          historySource('visit', ['stage_visited', 'stage_skipped'], [...patients, ...dates('`PatientHistory`.createdAt')]),
          ...unsavedVisitSources(patients, { moved: false, between: dates }),
        ];
      },
    };
    const chosen = sources[type] ? [sources[type]] : Object.values(sources);

    const hospitals = await Hospital.findAll({ attributes: ['id', 'name'], raw: true });
    const hospitalNames = Object.fromEntries(hospitals.map((h) => [h.id, h.name]));

    const { total, rows } = await pageEvents(chosen.flatMap((build) => build()), {
      replacements: {
        hospital: hospitalId || '',
        from: fromDate ? dayStart(fromDate) : '',
        to: toDate ? dayEnd(toDate) : '',
      },
      search: searchParams.get('search'),
      labels: { subtype: PHRASES, hospital_id: hospitalNames },
      limit,
      offset,
    });

    // Plans and payments are entered by provider admins, the rest by hospital staff.
    const byAdmin = (row) => row.kind === 'sub' || row.kind === 'pay';
    const [admins, users] = await Promise.all([
      peopleById(ProviderAdmin, rows.filter(byAdmin).map((row) => row.actor_id)),
      peopleById(User, rows.filter((row) => !byAdmin(row)).map((row) => row.actor_id)),
    ]);

    const logs = rows.map((row) => {
      const hospital = hospitalNames[row.hospital_id] || `Hospital #${row.hospital_id}`;
      return {
        id: `${row.kind}-${row.id}`,
        type: TYPE_OF[row.kind] || 'stage',
        subtype: row.subtype,
        hospital: { id: row.hospital_id, name: hospital },
        user: (byAdmin(row) ? admins : users).get(row.actor_id) || { id: null, name: 'System', role: 'system' },
        description: describe(row, hospital),
        time: row.at,
      };
    });

    return NextResponse.json({ total, page, limit, pages: Math.ceil(total / limit), logs });
  } catch (err) {
    console.error('Provider logs error:', err);
    return NextResponse.json({ error: 'Failed to fetch audit activity logs' }, { status: 500 });
  }
}
