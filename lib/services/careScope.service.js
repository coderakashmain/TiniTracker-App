import { literal } from 'sequelize';

/**
 * A mother with a baby has pregnancy and vaccine visits on one record. These
 * conditions keep the other department's visits out of what a person limited to
 * one department sees. `scope` comes from careScope(); null means no limit.
 * The ...Sql functions give the condition as text ('' for no limit); the others
 * give it as a list for [Op.and].
 */

const TYPES = ['pregnancy', 'immunization'];

const asList = (sql) => (sql ? [literal(sql)] : []);

/** WhatsApp messages: about a visit of this department, or about the patient. */
export function messagesInScopeSql(scope) {
  if (!TYPES.includes(scope)) return '';
  const general = scope === 'pregnancy'
    ? "'edd_updated', 'delivery_recorded', 'manual'"
    : "'delivery_recorded', 'manual'";
  return `(
    ${scope === 'immunization' ? "\`Notification\`.\`type\` <> 'edd_updated' AND" : ''}
    (
      \`Notification\`.\`patient_stage_id\` IN (
        SELECT ps.id FROM patient_stages ps
        JOIN stage_templates st ON ps.stage_template_id = st.id
        WHERE st.type = '${scope}'
      )
      OR (
        \`Notification\`.\`patient_stage_id\` IS NULL
        AND \`Notification\`.\`type\` IN (${general})
      )
    )
  )`;
}

export const messagesInScope = (scope) => asList(messagesInScopeSql(scope));

/** Visits that only the other department has, by name: saved events keep just the name. */
const otherVisitNames = (scope) => `(
  SELECT other.stage_name FROM stage_templates other
  WHERE other.type <> '${scope}'
    AND other.stage_name NOT IN (SELECT own.stage_name FROM stage_templates own WHERE own.type = '${scope}')
)`;

const jsonText = (column, field) => `JSON_UNQUOTE(JSON_EXTRACT(${column}, '$.${field}'))`;

/** PatientHistory events: not about a visit of the other department. */
export function historyInScopeSql(scope) {
  if (!TYPES.includes(scope)) return '';
  const data = '`PatientHistory`.`event_data`';
  return `COALESCE(${jsonText(data, 'stage_name')}, ${jsonText(data, 'visit_undone')}, '') NOT IN ${otherVisitNames(scope)}`;
}

export const historyInScope = (scope) => asList(historyInScopeSql(scope));

/** Bell notifications: not about a visit of the other department. */
export function bellInScope(scope) {
  if (!TYPES.includes(scope)) return [];
  return asList(
    `COALESCE(${jsonText('`AppNotification`.`meta`', 'stage_name')}, '') NOT IN ${otherVisitNames(scope)}`
  );
}
