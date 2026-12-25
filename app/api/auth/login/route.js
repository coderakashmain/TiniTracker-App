import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { User, Hospital } from '@/lib/db/models/index';
import { toPublicHospital } from '@/lib/utils/hospital';
import { getPlatformSettings } from '@/lib/services/platformSettings.service';
import { getUserPermissions, isAdmin } from '@/lib/utils/rbac';
import { hasLivePlan } from '@/lib/utils/subscriptions';
import { signUserToken, setSessionCookie } from '@/lib/utils/session';
import { userBlockedMessage } from '@/lib/utils/accountStatus';
import { checkLoginAttempts } from '@/lib/middleware/rateLimiter';
import { getClientIp } from '@/lib/utils/clientIp';

// Each password check is slow on purpose, so a very common name must use the email.
const MAX_SAME_NAME = 8;

export async function POST(request) {
  try {
    const platformSettings = await getPlatformSettings();
    if (platformSettings.maintenance_mode) {
      return NextResponse.json({
        error:   'maintenance_mode',
        message: platformSettings.maintenance_notice || 'The platform is undergoing maintenance. Please try again shortly.',
      }, { status: 503 });
    }

    const { email, password, remember: rememberMe } = await request.json();
    const remember = rememberMe !== false;
    if (!email || !password)
      return NextResponse.json({ error: 'Email/Username and password required' }, { status: 400 });

    if (typeof email !== 'string' || typeof password !== 'string')
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });

    const identifier = email.trim();

    const attempts = checkLoginAttempts(getClientIp(request), identifier);
    if (!attempts.allowed) {
      return NextResponse.json({ error: attempts.errorMessage, retryAfter: attempts.retryAfter }, { status: 429 });
    }

    const askForEmail = () => NextResponse.json({
      error: 'More than one person has this name. Please sign in with your email address.',
    }, { status: 401 });

    // An email belongs to one person, but a name can be shared, also across
    // hospitals: then the password shows whose account it is.
    const byEmail = await User.findOne({ where: { email: identifier }, include: [Hospital] });
    const candidates = byEmail
      ? [byEmail]
      : await User.findAll({ where: { name: identifier }, include: [Hospital], limit: MAX_SAME_NAME + 1 });
    if (candidates.length > MAX_SAME_NAME) return askForEmail();

    const matches = await Promise.all(candidates.map((u) => bcrypt.compare(password, u.password_hash)));
    const [user, another] = candidates.filter((_, i) => matches[i]);
    if (!user) return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    if (another) return askForEmail();

    // ── Platform Suspension check ──────────────────────────────────────────────
    if (user.Hospital?.is_blocked) {
      return NextResponse.json({
        error:   'hospital_blocked',
        message: 'This hospital has been temporarily suspended by the platform administrator. Please contact support.',
      }, { status: 403 });
    }

    if (user.is_blocked) {
      return NextResponse.json({
        error:   'user_blocked',
        message: userBlockedMessage(user),
      }, { status: 403 });
    }

    // ── Subscription gate ──────────────────────────────────────────────────────
    // Without a live plan only the admin may sign in, and only reaches the
    // renewal screen: every data API still answers subscription_expired.
    const planExpired = !(await hasLivePlan(user.hospital_id));
    if (planExpired && !isAdmin(user)) {
      return NextResponse.json({
        error:        'subscription_expired',
        message:      'Your hospital\'s subscription has expired or is inactive. Please ask your hospital admin to renew it.',
      }, { status: 403 });
    }
    // ─────────────────────────────────────────────────────────────────────────

    const token = signUserToken(user, { remember });

    const permissions = await getUserPermissions(user);

    const res = NextResponse.json({
      token,
      user: {
        id:                    user.id,
        name:                  user.name,
        email:                 user.email,
        role:                  user.role,
        hospital_id:           user.hospital_id,
        hospital:              user.Hospital?.name,
        hospital_name:         user.Hospital?.name,
        hospital_address:      user.Hospital?.address,
        hospital_phone:        user.Hospital?.phone,
        Hospital:              toPublicHospital(user.Hospital),
        force_password_change: user.force_password_change ?? false,
        subscription_expired:  planExpired,
        permissions,
      }
    });

    setSessionCookie(res, token, { remember });

    return res;

  } catch (err) {
    console.error('Login error:', err);
    return NextResponse.json({ error: 'Login failed' }, { status: 500 });
  }
}
