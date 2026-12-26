import { Op, literal } from 'sequelize';
import { AppNotification, AppNotificationRead } from '@/lib/db/models/index';
import { careScope, scopePatientTypes } from '@/lib/utils/rbac';
import { bellInScope } from '@/lib/services/careScope.service';

/**
 * Fire-and-forget in-app notification.
 * Errors are caught silently so they never block the main request.
 */
export async function createAppNotif(opts) {
  try {
    await AppNotification.create({
      hospital_id:  opts.hospital_id,
      event_type:   opts.event_type,
      title:        opts.title,
      body:         opts.body         || null,
      patient_id:   opts.patient_id   || null,
      patient_name: opts.patient_name || null,
      actor_id:     opts.actor_id     || null,
      actor_name:   opts.actor_name   || null,
      is_read:      false,
      meta:         opts.meta         || null,
    });
  } catch (err) {
    console.error('[AppNotif] Failed to create in-app notification:', err.message);
  }
}

/**
 * The bell notifications this person may see. Doctors only see patients and visits
 * of their own department, the same as everywhere else; hospital-wide news is for everyone.
 */
export async function visibleNotifs(user) {
  const where = { hospital_id: user.hospital_id };
  const scope = await careScope(user);
  if (!scope) return where;
  const types = scopePatientTypes(scope);

  const list = types.map((t) => `'${t}'`).join(',');
  const transfers = ['transfer_requested', 'transfer_answered'];
  return {
    ...where,
    [Op.and]: bellInScope(scope),
    [Op.or]: [
      { patient_id: { [Op.in]: literal(`(SELECT id FROM patients WHERE patient_type IN (${list}))`) } },
      { patient_id: null, event_type: { [Op.notIn]: transfers } },
      {
        // These name a patient who isn't ours yet, so the type is on the request.
        patient_id: null,
        event_type: { [Op.in]: transfers },
        [Op.and]: literal(`CAST(JSON_UNQUOTE(JSON_EXTRACT(\`AppNotification\`.\`meta\`, '$.transfer_id')) AS UNSIGNED)
          IN (SELECT id FROM transfer_requests WHERE patient_type IN (${list}))`),
      },
    ],
  };
}

/** Pinned announcements stay at the top of the bell until they are unpinned. */
const IS_PINNED = `(\`AppNotification\`.\`event_type\` = 'platform_announcement'
  AND CAST(JSON_UNQUOTE(JSON_EXTRACT(\`AppNotification\`.\`meta\`, '$.announcement_id')) AS UNSIGNED)
    IN (SELECT id FROM announcements WHERE is_pinned = 1))`;

/** The same list, pinned first, with `is_read` as it is for this person. */
export async function listNotifs(user, limit) {
  const items = await AppNotification.findAll({
    where: await visibleNotifs(user),
    attributes: { include: [[literal(IS_PINNED), 'is_pinned']] },
    order: [[literal(IS_PINNED), 'DESC'], ['createdAt', 'DESC'], ['id', 'DESC']],
    limit,
    raw: true,
  });
  const reads = await AppNotificationRead.findAll({
    where: { user_id: user.id, notification_id: items.map((n) => n.id) },
    raw: true,
  });
  const opened = new Set(reads.map((r) => r.notification_id));
  return items.map((n) => ({
    ...n,
    is_pinned: Boolean(n.is_pinned),
    is_read: Boolean(n.is_read)
      || n.id <= (user.notifs_read_upto || 0)
      || n.createdAt < user.createdAt // from before they joined
      || opened.has(n.id),
  }));
}

export async function countUnread(user) {
  return AppNotification.count({
    where: {
      [Op.and]: [
        await visibleNotifs(user),
        { is_read: { [Op.not]: true } },
        { id: { [Op.gt]: user.notifs_read_upto || 0 } },
        { createdAt: { [Op.gte]: user.createdAt } },
        { id: { [Op.notIn]: literal(`(SELECT notification_id FROM app_notification_reads WHERE user_id = ${Number(user.id)})`) } },
      ],
    },
  });
}

export async function markRead(user, id) {
  const notif = await AppNotification.findOne({ where: { [Op.and]: [await visibleNotifs(user), { id }] }, attributes: ['id'] });
  if (notif) await AppNotificationRead.upsert({ user_id: user.id, notification_id: notif.id });
}

export async function markAllRead(user) {
  const newest = (await AppNotification.max('id', { where: { hospital_id: user.hospital_id } })) || 0;
  await user.update({ notifs_read_upto: newest });
  await AppNotificationRead.destroy({ where: { user_id: user.id, notification_id: { [Op.lte]: newest } } });
}
