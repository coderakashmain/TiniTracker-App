/**
 * TiniTraker — In-Memory Sliding Window Rate Limiter
 * ═══════════════════════════════════════════════════════════════════════════
 * Edge & Node runtime compatible.
 * Defends against brute-force password guessing, OTP bombing/SMS quota drain,
 * and automated credential stuffing.
 *
 * Algorithm: Sliding Log Window
 *   Maintains timestamps of requests within the active time window for each client.
 *   Provides true sliding rate calculation (no burst at window boundaries).
 *   Self-cleaning: automatically prunes stale records to prevent memory leaks.
 *
 * ⚠️ IMPORTANT LIMITATION: this limiter is per-process, in-memory state. It is
 * NOT a shared/distributed limiter. Each server instance (and each serverless
 * lambda) keeps its own counters, so the effective limit multiplies by the
 * number of instances, and counters reset on restart. For multi-instance
 * deployments, move this to a shared store (Redis, Upstash, database) and do
 * not rely on this module for cross-instance protection.
 */

// In-memory store: Map<key, number[]>
const requestStore = new Map();

// Track last pruning time to avoid cleaning on every single request
let lastCleanup = Date.now();
const CLEANUP_INTERVAL_MS = 60 * 1000; // prune every 60s
const MAX_STORE_SIZE = 10000;          // hard cap on tracked keys

/**
 * Route tier configurations
 */
// `max` counts one visitor. `maxShared` is used instead when the visitor's own IP
// is unknown (TRUST_PROXY is not true), because then everybody lands in one count.
export const RATE_LIMIT_CONFIGS = {
  // Login endpoints: 10 attempts per minute per IP
  AUTH_LOGIN: {
    windowMs: 60 * 1000,
    max: 10,
    maxShared: 300,
    category: 'auth_login',
    errorMessage: 'Too many login attempts. Please wait a minute before trying again.',
  },

  // OTP dispatch: strict limit of 4 requests per minute (prevents SMS/email bombing & cost drain)
  AUTH_OTP_SEND: {
    windowMs: 60 * 1000,
    max: 4,
    maxShared: 30,
    category: 'auth_otp_send',
    errorMessage: 'Too many OTP requests. Please wait a minute before requesting another code.',
  },

  // OTP verification: max 6 attempts per minute (prevents brute-forcing 4-6 digit codes)
  AUTH_OTP_VERIFY: {
    windowMs: 60 * 1000,
    max: 6,
    maxShared: 60,
    category: 'auth_otp_verify',
    errorMessage: 'Too many verification attempts. Please wait a minute before trying again.',
  },

  // Account creation & hospital setup: 5 requests per 2 minutes
  AUTH_REGISTER: {
    windowMs: 120 * 1000,
    max: 5,
    maxShared: 50,
    category: 'auth_register',
    errorMessage: 'Too many registration requests. Please wait before attempting again.',
  },

  // TiniTraker admin sign-in. It comes through the admin site's server, so all admins
  // can share one IP; guessing one account's password is limited by AUTH_LOGIN_ACCOUNT.
  AUTH_PROVIDER_LOGIN: {
    windowMs: 60 * 1000,
    max: 60,
    maxShared: 300,
    category: 'auth_provider_login',
    errorMessage: 'Too many login attempts. Please wait a minute before trying again.',
  },

  // One account's sign-in attempts from one place. Checked in the login routes.
  AUTH_LOGIN_ACCOUNT: {
    windowMs: 60 * 1000,
    max: 10,
    category: 'auth_login_account',
    errorMessage: 'Too many login attempts. Please wait a minute before trying again.',
  },

  // Password reset submissions: 5 requests per minute
  AUTH_RESET: {
    windowMs: 60 * 1000,
    max: 5,
    maxShared: 50,
    category: 'auth_reset',
    errorMessage: 'Too many password reset requests. Please wait a minute before trying again.',
  },

  // Provider admin management APIs (reports, users, hospitals metrics): 600 req/min
  PROVIDER_API: {
    windowMs: 60 * 1000,
    max: 600,
    category: 'provider_api',
    errorMessage: 'Admin API request limit reached. Please slow down your requests.',
  },

  // Fallback for general API traffic: 120 requests per minute. A signed-in account
  // gets more, because several people at a hospital can work on one login.
  GENERAL_API: {
    windowMs: 60 * 1000,
    max: 120,
    maxSignedIn: 600,
    category: 'general_api',
    errorMessage: 'API request limit reached. Please slow down your requests.',
  },
};

/**
 * Match a pathname to its corresponding rate limit tier.
 * Returns null if the path is explicitly exempt (e.g., health check).
 */
export function getRateLimitConfig(pathname) {
  // Health checks are exempt
  if (pathname === '/api/health' || pathname.startsWith('/api/health/')) {
    return null;
  }

  // 1. Login
  if (pathname === '/api/auth/login') {
    return RATE_LIMIT_CONFIGS.AUTH_LOGIN;
  }
  if (pathname === '/api/provider/auth/login') {
    return RATE_LIMIT_CONFIGS.AUTH_PROVIDER_LOGIN;
  }

  // 2. OTP Send
  if (
    pathname === '/api/auth/send-otp' ||
    pathname === '/api/auth/forgot-password/send-otp'
  ) {
    return RATE_LIMIT_CONFIGS.AUTH_OTP_SEND;
  }

  // 3. OTP Verify
  if (pathname === '/api/auth/verify-otp') {
    return RATE_LIMIT_CONFIGS.AUTH_OTP_VERIFY;
  }

  // 4. Registration & Setup
  if (pathname === '/api/auth/register' || pathname === '/api/setup/init') {
    return RATE_LIMIT_CONFIGS.AUTH_REGISTER;
  }

  // 5. Password Reset Submit
  if (pathname === '/api/auth/forgot-password/reset') {
    return RATE_LIMIT_CONFIGS.AUTH_RESET;
  }

  // 6. Provider Admin management APIs (higher throughput tier)
  if (pathname.startsWith('/api/provider/')) {
    return RATE_LIMIT_CONFIGS.PROVIDER_API;
  }

  // 7. General API fallback
  if (pathname.startsWith('/api/')) {
    return RATE_LIMIT_CONFIGS.GENERAL_API;
  }

  return null;
}

/**
 * Internal cleanup to prevent memory leaks from accumulated IP keys.
 */
function pruneStaleEntries(now) {
  if (now - lastCleanup < CLEANUP_INTERVAL_MS && requestStore.size < MAX_STORE_SIZE) {
    return;
  }

  lastCleanup = now;

  // Purge expired entries (older than max possible window: 2 minutes)
  const maxThreshold = now - 120 * 1000;
  for (const [key, timestamps] of requestStore.entries()) {
    const valid = timestamps.filter((t) => t > maxThreshold);
    if (valid.length === 0) {
      requestStore.delete(key);
    } else {
      requestStore.set(key, valid);
    }
  }

  // If still above hard cap, evict oldest 25% of keys
  if (requestStore.size >= MAX_STORE_SIZE) {
    let count = 0;
    const target = Math.floor(MAX_STORE_SIZE * 0.25);
    for (const key of requestStore.keys()) {
      requestStore.delete(key);
      count++;
      if (count >= target) break;
    }
  }
}

/**
 * Check and record a request against the rate limiter.
 *
 * @param {string} ip - Client IP address
 * @param {object} config - Rule configuration ({ windowMs, max, category, errorMessage })
 * @returns {object} { allowed: boolean, limit: number, remaining: number, resetSeconds: number, retryAfter: number, errorMessage: string }
 */
export function checkRateLimit(ip, config, { userKey = null } = {}) {
  if (!config) {
    return { allowed: true };
  }

  const now = Date.now();
  pruneStaleEntries(now);

  const key = `${config.category}:${userKey || ip}`;
  const windowStart = now - config.windowMs;

  let timestamps = requestStore.get(key) || [];

  // Filter to keep only requests inside active sliding window
  timestamps = timestamps.filter((t) => t > windowStart);

  const ipKnown = process.env.TRUST_PROXY === 'true';
  const normalMax = (userKey ? config.maxSignedIn : !ipKnown && config.maxShared) || config.max;
  const isLocalDev = (ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') && process.env.NODE_ENV !== 'production';
  const effectiveMax = isLocalDev && !config.category.startsWith('auth_otp') ? Math.max(config.max * 5, 600) : normalMax;

  if (timestamps.length >= effectiveMax) {
    const oldest = timestamps[0];
    const retryAfterMs = oldest + config.windowMs - now;
    const retryAfter = Math.max(1, Math.ceil(retryAfterMs / 1000));

    return {
      allowed: false,
      limit: effectiveMax,
      remaining: 0,
      resetSeconds: retryAfter,
      retryAfter,
      errorMessage: config.errorMessage,
    };
  }

  // Record this request
  timestamps.push(now);
  requestStore.set(key, timestamps);

  const remaining = effectiveMax - timestamps.length;
  const resetSeconds = Math.ceil(config.windowMs / 1000);

  return {
    allowed: true,
    limit: effectiveMax,
    remaining,
    resetSeconds,
    retryAfter: 0,
  };
}

/**
 * Utility helper to reset limits for a key (useful for tests or successful auth workflows)
 */
export function resetRateLimit(ip, category) {
  if (category) {
    requestStore.delete(`${category}:${ip}`);
  } else {
    for (const key of requestStore.keys()) {
      if (key.endsWith(`:${ip}`)) {
        requestStore.delete(key);
      }
    }
  }
}

/** Limit password guessing on one account, also when visitor IPs are unknown. */
export function checkLoginAttempts(ip, identifier) {
  return checkRateLimit(ip, RATE_LIMIT_CONFIGS.AUTH_LOGIN_ACCOUNT, {
    userKey: `${ip}|${String(identifier).trim().toLowerCase()}`,
  });
}
