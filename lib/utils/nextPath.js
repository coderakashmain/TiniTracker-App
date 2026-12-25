/**
 * Where to go after signing in. The page asked for travels as ?next= in the
 * address, which anybody can write, so only this site's own pages are accepted.
 */
export const HOME_PATH = '/dashboard';

const NOT_AFTER_LOGIN = /^\/(login|register|setup|change-password|provider|api)(\/|$)/;

/** The asked page when it is one of ours, else the dashboard. */
export function safeNextPath(next) {
  if (typeof next !== 'string' || !next.startsWith('/')) return HOME_PATH;
  try {
    const base = 'http://this.site';
    const url = new URL(next, base);
    if (url.origin !== base || url.pathname.startsWith('//')) return HOME_PATH;
    if (url.pathname === '/' || NOT_AFTER_LOGIN.test(url.pathname)) return HOME_PATH;
    return url.pathname + url.search + url.hash;
  } catch {
    return HOME_PATH;
  }
}

/** `path`, remembering the page to open afterwards. */
export function withNext(path, next) {
  const target = safeNextPath(next);
  return target === HOME_PATH ? path : `${path}?next=${encodeURIComponent(target)}`;
}

/** The page that is open now, to come back to it. */
export function currentPath() {
  return typeof window === 'undefined' ? HOME_PATH : window.location.pathname + window.location.search;
}
