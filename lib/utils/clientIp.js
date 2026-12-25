/**
 * TiniTraker — Client IP & Reverse-Proxy Resolver Utility
 * ═══════════════════════════════════════════════════════════════════════════
 * Edge & Node runtime compatible.
 * Extracts, sanitizes, and validates client IP addresses across reverse proxies
 * (Cloudflare, Nginx, AWS ALB, Vercel, Docker).
 *
 * Security Protections:
 *  - Header injection defense (strips non-IP characters)
 *  - Port stripping (e.g., 203.0.113.195:52311 -> 203.0.113.195)
 *  - IPv4-mapped IPv6 normalization (::ffff:127.0.0.1 -> 127.0.0.1)
 *  - Multi-hop X-Forwarded-For resolution, read from the trusted end
 *  - Fallback safe IP default (127.0.0.1)
 */

const IPV4_REGEX = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

/** The 8 groups of an IPv6 address as numbers, or null when it is not one. */
function ipv6Groups(ip) {
  if (!/^[0-9a-f:]+$/i.test(ip)) return null;
  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const [head, tail = []] = halves.map((half) => (half ? half.split(':') : []));
  if ([...head, ...tail].some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  return [...head, ...Array(missing).fill('0'), ...tail].map((g) => parseInt(g, 16));
}

/**
 * Clean and validate an individual IP candidate string.
 * Returns the sanitized IP or null if invalid.
 */
export function sanitizeIp(candidate) {
  if (!candidate || typeof candidate !== 'string') return null;

  let ip = candidate.trim();

  // Strip IPv6 brackets if present, e.g. [::1]:8080
  if (ip.startsWith('[') && ip.includes(']')) {
    ip = ip.substring(1, ip.indexOf(']'));
  } else if (ip.includes(':') && ip.includes('.')) {
    // IPv4 with port, e.g. 192.168.1.1:8080 or ::ffff:192.168.1.1
    if (ip.startsWith('::ffff:')) {
      ip = ip.replace('::ffff:', '');
    } else {
      ip = ip.split(':')[0];
    }
  } else if (!ip.includes(':') && ip.includes('.')) {
    // Pure IPv4 with possible port (already covered above or plain)
    ip = ip.split(':')[0];
  }

  // Normalize loopback representations
  if (ip === '::1' || ip === '::ffff:127.0.0.1') {
    return '127.0.0.1';
  }

  // Validate format
  if (IPV4_REGEX.test(ip) || ipv6Groups(ip)) {
    return ip;
  }

  return null;
}

// Cloudflare's own addresses, from https://www.cloudflare.com/ips/
const CLOUDFLARE_V4 = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18',
  '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17',
  '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
];
const CLOUDFLARE_V6 = [
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32',
  '2a06:98c0::/29', '2c0f:f248::/32',
];

const ipv4Number = (ip) => ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);
const ipv6Prefix = (ip) => {
  const [a, b] = ipv6Groups(ip);
  return a * 65536 + b;
};

/** Is this (already cleaned) address one of Cloudflare's servers? */
function isCloudflareIp(ip) {
  const v6 = ip.includes(':');
  const value = v6 ? ipv6Prefix(ip) : ipv4Number(ip);
  return (v6 ? CLOUDFLARE_V6 : CLOUDFLARE_V4).some((range) => {
    const [base, bits] = range.split('/');
    const size = 2 ** (32 - Number(bits));
    const start = v6 ? ipv6Prefix(base) : ipv4Number(base);
    return value >= start && value < start + size;
  });
}

/**
 * Extracts the client's real IP address from a request.
 *
 * SECURITY: a visitor can send any forwarding header they like, so these are only
 * used when TRUST_PROXY=true, and then only the parts our own proxy wrote:
 *
 *  1. x-forwarded-for, read from the right. Each proxy adds the address it was
 *     called from at the end; whatever the visitor made up stays on the left.
 *     Private addresses at the end are our own servers and are stepped over.
 *  2. x-real-ip, when x-forwarded-for names no outside address.
 *  3. cf-connecting-ip, only when the address found above is Cloudflare's.
 *
 * The proxy in front must therefore set (Nginx):
 *   proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
 *   proxy_set_header X-Real-IP       $remote_addr;
 *
 * Without TRUST_PROXY=true the direct socket address is used, or 127.0.0.1 when
 * the runtime does not expose one.
 *
 * @param {Request|object} request - Next.js Request, Web standard Request, or Node req
 * @returns {string} Sanitized IP address
 */
export function getClientIp(request) {
  if (!request) return '127.0.0.1';

  // Support both Web standard Request (request.headers.get) and Node req (request.headers['...'])
  const getHeader = (name) => {
    if (typeof request.headers?.get === 'function') {
      return request.headers.get(name);
    }
    return request.headers?.[name] || null;
  };

  if (process.env.TRUST_PROXY === 'true') {
    const hops = String(getHeader('x-forwarded-for') || '')
      .split(',')
      .map((hop) => hop.trim())
      .filter(Boolean)
      .reverse();
    // An unreadable hop ends the search too: everything left of it is not ours.
    const outside = hops.find((hop) => !isPrivateIp(hop));
    // Next.js itself fills in x-forwarded-for with the proxy's own (private) address
    // when the proxy sent none; x-real-ip knows better then.
    const peer = outside
      ? sanitizeIp(outside)
      : sanitizeIp(getHeader('x-real-ip')) || sanitizeIp(hops[0]);
    if (peer) {
      return (isCloudflareIp(peer) && sanitizeIp(getHeader('cf-connecting-ip'))) || peer;
    }
  }

  const socketIp = request.ip || request.socket?.remoteAddress || request.connection?.remoteAddress;
  return sanitizeIp(socketIp) || '127.0.0.1';
}

/**
 * Checks if an IP is within a private / local network subnet.
 *
 * @param {string} ip
 * @returns {boolean}
 */
export function isPrivateIp(ip) {
  const sanitized = sanitizeIp(ip);
  if (!sanitized) return false;

  if (
    sanitized === '127.0.0.1' ||
    sanitized.startsWith('10.') ||
    sanitized.startsWith('192.168.') ||
    sanitized.startsWith('169.254.')
  ) {
    return true;
  }

  // fc00::/7 (private) and fe80::/10 (this network only)
  if (sanitized.includes(':')) {
    const [first] = ipv6Groups(sanitized);
    return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
  }

  // 172.16.0.0/12 (172.16.x.x - 172.31.x.x)
  if (sanitized.startsWith('172.')) {
    const parts = sanitized.split('.');
    const second = parseInt(parts[1], 10);
    if (second >= 16 && second <= 31) return true;
  }

  return false;
}

/**
 * Masks an IP for privacy-compliant / GDPR-compliant logging.
 * (e.g. 203.0.113.195 -> 203.0.113.0)
 *
 * @param {string} ip
 * @returns {string}
 */
export function anonymizeIp(ip) {
  const sanitized = sanitizeIp(ip);
  if (!sanitized) return '0.0.0.0';

  if (sanitized.includes('.')) {
    const parts = sanitized.split('.');
    parts[3] = '0';
    return parts.join('.');
  }

  return sanitized;
}
