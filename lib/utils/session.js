import jwt from 'jsonwebtoken';

const REMEMBER_DAYS = 30;

/**
 * Sign a hospital-user session token. `tv` is the user's token version: it goes
 * up on every password change, which ends all sessions opened before it.
 * `rm: false` marks a sign-in without "Remember me", so a renewed cookie keeps it.
 * With "Remember me" the token lasts as long as its cookie.
 */
export function signUserToken(user, { remember = true } = {}) {
  return jwt.sign(
    {
      id: user.id, type: 'user', role: user.role, hospital_id: user.hospital_id, tv: user.token_version || 0,
      ...(remember ? {} : { rm: false }),
    },
    process.env.JWT_SECRET,
    { expiresIn: remember ? `${REMEMBER_DAYS}d` : (process.env.JWT_EXPIRES_IN || '7d') }
  );
}

/** Without "Remember me" the cookie has no end date, so the browser drops it when it closes. */
export function setSessionCookie(res, token, { remember = true } = {}) {
  res.cookies.set('tinitraker_token', token, {
    path: '/',
    ...(remember ? { maxAge: REMEMBER_DAYS * 24 * 60 * 60 } : {}),
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    httpOnly: true,
  });
}
