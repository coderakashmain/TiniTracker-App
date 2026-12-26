// Hospitals get the title in a 200 character column with a label such as
// "[URGENT]" in front of it, so it has to be shorter than that.
export const MAX_TITLE = 180;
export const MAX_MESSAGE = 5000;
export const PRIORITIES = ['info', 'warning', 'urgent'];

/** Returns why an announcement's text can't be saved, or null when it is fine. */
export function announcementTextProblem(title, message) {
  if (String(title).trim().length > MAX_TITLE) return `Title must be ${MAX_TITLE} characters or less`;
  if (String(message).trim().length > MAX_MESSAGE) return `Message must be ${MAX_MESSAGE} characters or less`;
  return null;
}
