import { QueryTypes } from 'sequelize';
import { sequelize } from '@/lib/db/models/index';
import { SYSTEM_SKIPS } from '@/lib/utils/skipReasons';

/**
 * Activity lists made of rows from several tables. Each source is a SELECT made
 * with `source()`; the database joins, searches, sorts and pages them together,
 * so the totals and the search always cover everything.
 */

const COLUMNS = ['id', 'at', 'subtype', 'hospital_id', 'patient_id', 'patient_name', 'actor_id', 'actor_name', 'data', 'words'];
const TEXT_COLUMNS = new Set(['subtype', 'patient_name', 'actor_name', 'data', 'words']);

const asText = (sql) => `CONVERT(${sql} USING utf8mb4) COLLATE utf8mb4_unicode_ci`;

/** A quoted SQL text, for the fixed names in this code only. */
const quoted = (value) => `'${value}'`;

export const jsonField = (column, field) => `JSON_UNQUOTE(JSON_EXTRACT(${column}, '$.${field}'))`;

/**
 * One table's part of the list. `columns` holds SQL for the COLUMNS above; missing
 * ones are empty. `words` lists the SQL texts that the search looks in.
 */
export function source(kind, columns, from, where) {
  const { words = [], ...rest } = columns;
  const all = { ...rest, words: `CONCAT_WS(' ', ${words.join(', ') || "''"})` };
  const select = COLUMNS.map((name) => {
    const sql = all[name] ?? 'NULL';
    return `${TEXT_COLUMNS.has(name) ? asText(sql) : sql} AS ${name}`;
  });
  return `SELECT ${quoted(kind)} AS kind, ${select.join(', ')} FROM ${from} WHERE ${where.filter(Boolean).join(' AND ') || '1 = 1'}`;
}

/**
 * Every typed word has to be found in the row's words, or in a name the row only
 * has a key for: `labels` is { column: { key: text } }, such as what the screen
 * says for each subtype.
 */
function searchFilter(search, labels) {
  const replacements = {};
  const words = String(search || '').trim().toLowerCase().split(/\s+/)
    .map((word) => word.replace(/^[("'“:,]+|[)"'”:,]+$/g, '')).filter(Boolean).slice(0, 8);
  const conditions = words.map((word, i) => {
    replacements[`word${i}`] = `%${word.replace(/[\\%_]/g, '\\$&')}%`;
    const found = [`words LIKE :word${i}`];
    for (const [column, texts] of Object.entries(labels)) {
      const keys = Object.keys(texts).filter((key) => String(texts[key]).toLowerCase().includes(word));
      if (!keys.length) continue;
      replacements[`${column}${i}`] = keys;
      found.push(`${column} IN (:${column}${i})`);
    }
    return `(${found.join(' OR ')})`;
  });
  return { sql: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', replacements };
}

/** One page of the joined sources, newest first, with the total of all pages. */
export async function pageEvents(sources, { replacements = {}, search = '', labels = {}, limit, offset }) {
  if (!sources.length) return { total: 0, rows: [] };
  const filter = searchFilter(search, labels);
  const list = `FROM (${sources.join(' UNION ALL ')}) AS events ${filter.sql}`;
  const values = { ...replacements, ...filter.replacements };
  const [[{ total }], rows] = await Promise.all([
    sequelize.query(`SELECT COUNT(*) AS total ${list}`, { replacements: values, type: QueryTypes.SELECT }),
    sequelize.query(`SELECT * ${list} ORDER BY at DESC, kind, id DESC LIMIT :limit OFFSET :offset`, {
      replacements: { ...values, limit, offset }, type: QueryTypes.SELECT,
    }),
  ]);
  return { total: Number(total), rows: rows.map((row) => ({ ...row, data: row.data ? JSON.parse(row.data) : {} })) };
}

/** The date range as SQL, for a column. Uses :from and :to. */
export const between = (column, from, to) => [from && `${column} >= :from`, to && `${column} <= :to`];

const HISTORY = '`PatientHistory`';

/** Saved events of patients. The person and time are of the event itself. */
export function historySource(kind, types, where) {
  const field = (name) => jsonField(`${HISTORY}.event_data`, name);
  return source(kind, {
    id: `${HISTORY}.id`,
    at: `${HISTORY}.createdAt`,
    subtype: `${HISTORY}.event_type`,
    hospital_id: 'p.hospital_id',
    patient_id: 'p.id',
    patient_name: 'p.name',
    actor_id: `${HISTORY}.performed_by`,
    data: `${HISTORY}.event_data`,
    words: ['p.name', 'p.child_name', 'u.name', ...['stage_name', 'visit_undone', 'reason', 'child_name', 'delivery_mode', 'to_hospital_name', 'from_hospital_name'].map(field)],
  }, `patient_history ${HISTORY} JOIN patients p ON p.id = ${HISTORY}.patient_id LEFT JOIN users u ON u.id = ${HISTORY}.performed_by`, [
    `${HISTORY}.event_type IN (${types.map(quoted).join(', ')})`,
    ...where,
  ]);
}

/**
 * Visits done, skipped or moved without a saved event, such as those brought over
 * from an older system. What the system skipped by itself is left out.
 */
export function unsavedVisitSources(where, { moved = true, between: dates }) {
  const saved = (type) => `EXISTS (
    SELECT 1 FROM patient_history saved
    WHERE saved.patient_id = ps.patient_id AND saved.event_type = '${type}'
      AND (${jsonField('saved.event_data', 'stage_name')} = st.stage_name OR ${jsonField('saved.event_data', 'stage_id')} = ps.id)
  )`;
  const build = (kind, subtype, actor, data, conditions) => source(kind, {
    id: 'ps.id',
    at: 'ps.updatedAt',
    subtype: quoted(subtype),
    hospital_id: 'p.hospital_id',
    patient_id: 'p.id',
    patient_name: 'p.name',
    actor_id: actor,
    data,
    words: ['p.name', 'p.child_name', 'u.name', 'st.stage_name', 'ps.skip_reason'],
  }, `patient_stages ps
      JOIN patients p ON p.id = ps.patient_id
      JOIN stage_templates st ON st.id = ps.stage_template_id
      LEFT JOIN users u ON u.id = ${actor}`, [...conditions, `NOT ${saved(subtype)}`, ...dates('ps.updatedAt'), ...where]);

  return [
    build('vis', 'stage_visited', 'ps.recorded_by', "JSON_OBJECT('stage_name', st.stage_name)", [
      "ps.status = 'visited'",
      // The delivery is in the list as its own event.
      "NOT (st.stage_code = 'DELIVERY' AND EXISTS (SELECT 1 FROM patient_history d WHERE d.patient_id = ps.patient_id AND d.event_type = 'delivery_recorded'))",
    ]),
    build('skip', 'stage_skipped', 'ps.recorded_by', "JSON_OBJECT('stage_name', st.stage_name, 'reason', ps.skip_reason)", [
      "ps.status = 'skipped'",
      `COALESCE(ps.skip_reason, '') NOT IN (${SYSTEM_SKIPS.map(quoted).join(', ')})`,
    ]),
    // Once the visit is closed, recorded_by is who closed it, not who moved it.
    ...(moved ? [build('rsch', 'stage_rescheduled', "IF(ps.status IN ('pending', 'notified'), ps.recorded_by, NULL)", "JSON_OBJECT('stage_name', st.stage_name, 'new_date', DATE_FORMAT(ps.scheduled_date, '%Y-%m-%d'), 'reason', ps.override_reason)", [
      'ps.date_overridden = 1',
      // Visits moved along with another one belong to that one's event.
      "COALESCE(ps.override_reason, '') NOT LIKE 'Cascaded (%'",
    ])] : []),
  ];
}
