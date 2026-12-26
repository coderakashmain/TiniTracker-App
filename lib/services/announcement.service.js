import { Op } from 'sequelize';
import { Announcement, AppNotification, Hospital } from '@/lib/db/models/index';

/**
 * Hospitals read an announcement in their bell list, as their own copy of it.
 * Whether it is pinned is always read from the announcement itself.
 */

const EVENT_TYPE = 'platform_announcement';
const PREFIX = { urgent: '🚨 [URGENT] ', warning: '⚠️ [NOTICE] ', info: '📢 ' };

const copyText = (announcement) => ({
  title: `${PREFIX[announcement.priority] || PREFIX.info}${announcement.title}`,
  body: announcement.message,
  meta: {
    announcement_id: announcement.id,
    priority: announcement.priority,
    broadcast: announcement.target_type === 'all',
    announced_at: announcement.createdAt,
  },
});

const copiesOf = (announcement) => ({ event_type: EVENT_TYPE, 'meta.announcement_id': announcement.id });

async function sendCopies(announcement, hospitalIds, transaction) {
  const sent = await AppNotification.findAll({
    where: { ...copiesOf(announcement), hospital_id: { [Op.in]: hospitalIds } },
    attributes: ['hospital_id'],
    raw: true,
    transaction,
  });
  const have = new Set(sent.map((n) => n.hospital_id));
  const missing = hospitalIds.filter((id) => !have.has(id));
  await AppNotification.bulkCreate(missing.map((hospital_id) => ({
    ...copyText(announcement),
    hospital_id,
    event_type: EVENT_TYPE,
    actor_name: announcement.sender_name,
  })), { transaction });
  return missing.length;
}

/** Send it to every hospital it is meant for that doesn't have it yet. Returns how many. */
export async function deliverAnnouncement(announcement, transaction) {
  if (announcement.target_type !== 'all') return sendCopies(announcement, [Number(announcement.target_hospital_id)], transaction);
  const hospitals = await Hospital.findAll({ attributes: ['id'], where: { is_blocked: false }, raw: true, transaction });
  return sendCopies(announcement, hospitals.map((h) => h.id), transaction);
}

/** For a hospital that just joined or came back: the pinned announcements it hasn't got. */
export async function deliverPinnedTo(hospitalId, transaction) {
  const pinned = await Announcement.findAll({
    where: { is_pinned: true, target_type: 'all' }, order: [['createdAt', 'ASC']], transaction,
  });
  for (const announcement of pinned) await sendCopies(announcement, [hospitalId], transaction);
}

export async function updateCopies(announcement, transaction) {
  await AppNotification.update(copyText(announcement), { where: copiesOf(announcement), transaction });
}

export async function removeCopies(announcement, transaction) {
  await AppNotification.destroy({ where: copiesOf(announcement), transaction });
}
