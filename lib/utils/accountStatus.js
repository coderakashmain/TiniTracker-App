// Who switched an account off (users.blocked_by). Empty on a blocked account
// means the platform, which was the only one who could before.
export const BLOCKED_BY_HOSPITAL = 'hospital';
export const BLOCKED_BY_PLATFORM = 'platform';

/** What a person with a switched-off account is told. */
export function userBlockedMessage(user) {
  return user.blocked_by === BLOCKED_BY_HOSPITAL
    ? 'Your account has been switched off by your hospital. Please ask your hospital admin.'
    : 'Your user account has been suspended by the platform administrator. Please contact support.';
}
