import jwt from 'jsonwebtoken';

/**
 * Sign a hospital-user session token. `tv` is the user's token version: it goes
 * up on every password change, which ends all sessions opened before it.
 */
export function signUserToken(user) {
  return jwt.sign(
    { id: user.id, type: 'user', role: user.role, hospital_id: user.hospital_id, tv: user.token_version || 0 },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );
}

export function setSessionCookie(res, token) {
  res.cookies.set('tinitraker_token', token, {
    path: '/',
    maxAge: 30 * 24 * 60 * 60,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    httpOnly: true,
  });
}
