import crypto from 'node:crypto';
import dns from 'node:dns';
import net from 'node:net';
import path from 'node:path';

// ---------------------------------------------------------------------------
// 1. Salted Scrypt Password Hashing & Seamless Legacy SHA-256 Migration
// ---------------------------------------------------------------------------

const SCRYPT_PREFIX = 'scrypt$';
const SCRYPT_KEYLEN = 64;
const SCRYPT_COST_PARAMS = { N: 16384, r: 8, p: 1 };

export function isScryptHash(value: string | undefined | null): boolean {
  const s = String(value || '').trim();
  if (!s.startsWith(SCRYPT_PREFIX)) return false;
  const parts = s.split('$');
  return parts.length === 3 && parts[1].length >= 16 && parts[2].length === SCRYPT_KEYLEN * 2;
}

export function isLegacySha256Hex(value: string | undefined | null): boolean {
  return /^[a-f0-9]{64}$/i.test(String(value || '').trim());
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex').toLowerCase();
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  const a = String(aHex || '').trim().toLowerCase();
  const b = String(bHex || '').trim().toLowerCase();
  if (!a || a.length !== b.length || a.length % 2 !== 0) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

export function hashPasswordScrypt(secretInput: string): string {
  const input = String(secretInput || '');
  if (!input) {
    throw new Error('Cannot hash empty secret input.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(input, salt, SCRYPT_KEYLEN, SCRYPT_COST_PARAMS).toString('hex');
  return `${SCRYPT_PREFIX}${salt}$${derived}`;
}

export function verifyScryptPassword(secretInput: string, storedHash: string): boolean {
  if (!secretInput || !isScryptHash(storedHash)) return false;
  const parts = String(storedHash).trim().split('$');
  const salt = parts[1];
  const expectedHex = parts[2];
  try {
    const derived = crypto.scryptSync(secretInput, salt, SCRYPT_KEYLEN, SCRYPT_COST_PARAMS).toString('hex');
    return timingSafeHexEqual(derived, expectedHex);
  } catch {
    return false;
  }
}

/**
 * Normalizes a secret submitted by a client into a canonical 64-char SHA-256 hex digest
 * before wrapping it in salted scrypt, so both plainPassword and client-SHA256 logins match.
 */
export function canonicalizeSecretForScrypt(options: {
  plain?: string;
  sha256OrSecret?: string;
}): string {
  const cleanPlain = typeof options.plain === 'string' ? options.plain : '';
  if (cleanPlain) {
    return sha256Hex(cleanPlain);
  }
  const cleanSecret = String(options.sha256OrSecret || '').trim();
  if (!cleanSecret) return '';
  return isLegacySha256Hex(cleanSecret) ? cleanSecret.toLowerCase() : sha256Hex(cleanSecret);
}

export function upgradeLegacyHashToScrypt(storedHash: string | undefined | null): string | undefined {
  const raw = String(storedHash || '').trim();
  if (!raw) return undefined;
  if (isScryptHash(raw)) return raw;
  const canonical = isLegacySha256Hex(raw) ? raw.toLowerCase() : sha256Hex(raw);
  return hashPasswordScrypt(canonical);
}

export function verifyPasswordWithUpgrade(
  storedHash: string | undefined | null,
  candidates: { plain?: string; providedHash?: string }
): { valid: boolean; upgradedHash?: string } {
  const stored = String(storedHash || '').trim();
  if (!stored) return { valid: false };

  const plainRaw = typeof candidates.plain === 'string' ? candidates.plain : '';
  const plainTrimmed = plainRaw.trim();
  const providedRaw = String(candidates.providedHash || '').trim();

  const candidateDigests = new Set<string>();
  if (plainRaw) candidateDigests.add(sha256Hex(plainRaw));
  if (plainTrimmed) candidateDigests.add(sha256Hex(plainTrimmed));
  if (providedRaw) {
    if (isLegacySha256Hex(providedRaw)) {
      candidateDigests.add(providedRaw.toLowerCase());
    } else {
      candidateDigests.add(sha256Hex(providedRaw));
    }
  }

  if (isScryptHash(stored)) {
    for (const digest of candidateDigests) {
      if (verifyScryptPassword(digest, stored)) {
        return { valid: true };
      }
    }
    if (plainRaw && verifyScryptPassword(plainRaw, stored)) {
      return { valid: true };
    }
    if (plainTrimmed && plainTrimmed !== plainRaw && verifyScryptPassword(plainTrimmed, stored)) {
      return { valid: true };
    }
    return { valid: false };
  }

  // Legacy unsalted SHA-256 verification + automatic scrypt migration
  const storedLower = stored.toLowerCase();
  for (const digest of candidateDigests) {
    if (timingSafeHexEqual(digest, storedLower)) {
      return { valid: true, upgradedHash: hashPasswordScrypt(digest) };
    }
  }
  return { valid: false };
}

// ---------------------------------------------------------------------------
// 2. Cryptographic HMAC-SHA256 Session Tokens
// ---------------------------------------------------------------------------

export interface SessionTokenPayload {
  uid: string;
  role: 'admin' | 'user';
  sid: string;
  iat: number;
  exp: number;
}

const TOKEN_PREFIX = 'nova_v1';
let ephemeralFallbackSecret: string | null = null;

export function resolveSessionSecret(): string {
  const configured = String(process.env.SESSION_SECRET || '').trim();
  if (configured.length >= 16) return configured;
  if (!ephemeralFallbackSecret) {
    ephemeralFallbackSecret = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralFallbackSecret;
}

export function signSessionToken(
  input: { uid: string; role: 'admin' | 'user'; sid: string; ttlMs?: number },
  secretOverride?: string
): string {
  const now = Date.now();
  const ttlMs = Math.max(60_000, Number(input.ttlMs || 30 * 24 * 60 * 60 * 1000));
  const payload: SessionTokenPayload = {
    uid: String(input.uid || '').trim(),
    role: input.role === 'admin' ? 'admin' : 'user',
    sid: String(input.sid || '').trim(),
    iat: now,
    exp: now + ttlMs
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signingKey = secretOverride || resolveSessionSecret();
  const sig = crypto.createHmac('sha256', signingKey).update(`${TOKEN_PREFIX}.${encoded}`).digest('base64url');
  return `${TOKEN_PREFIX}.${encoded}.${sig}`;
}

export function verifySessionToken(
  token: string | undefined | null,
  secretOverride?: string
): SessionTokenPayload | null {
  const raw = String(token || '').trim();
  if (!raw) return null;
  const parts = raw.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) return null;

  const [, encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const signingKey = secretOverride || resolveSessionSecret();
  const expectedSig = crypto
    .createHmac('sha256', signingKey)
    .update(`${TOKEN_PREFIX}.${encoded}`)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.uid !== 'string' || !parsed.uid.trim()) return null;
    if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return null;
    return {
      uid: parsed.uid.trim(),
      role: parsed.role === 'admin' ? 'admin' : 'user',
      sid: String(parsed.sid || '').trim(),
      iat: Number(parsed.iat || 0),
      exp: parsed.exp
    };
  } catch {
    return null;
  }
}

export function extractBearerToken(
  authHeader: string | string[] | undefined,
  fallbackToken?: unknown
): string {
  const headerVal = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  const str = String(headerVal || '').trim();
  if (str.toLowerCase().startsWith('bearer ')) {
    return str.slice(7).trim();
  }
  if (typeof fallbackToken === 'string' && fallbackToken.trim()) {
    return fallbackToken.trim();
  }
  return '';
}

// ---------------------------------------------------------------------------
// 3. SSRF Hardening: IPv4 / IPv6 Private-Range Detection & DNS Verification
// ---------------------------------------------------------------------------

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    if (part.length > 1 && part.startsWith('0')) return null; // reject octal lookalikes
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    octets.push(n);
  }
  return [octets[0], octets[1], octets[2], octets[3]];
}

function isPrivateIpv4Octets([a, b, c]: [number, number, number, number]): boolean {
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // multicast & reserved (224.0.0.0/4+)
  return false;
}

function expandIpv6ToWords(ip: string): number[] | null {
  const clean = ip.split('%')[0].toLowerCase();
  if (!clean.includes(':')) return null;

  // Handle embedded IPv4 tail like ::ffff:127.0.0.1
  let work = clean;
  const lastColon = work.lastIndexOf(':');
  const tail = work.slice(lastColon + 1);
  if (tail.includes('.')) {
    const octets = parseIpv4Octets(tail);
    if (!octets) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    work = `${work.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColonParts = work.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseSegmentList = (segStr: string): number[] | null => {
    if (!segStr) return [];
    const list = segStr.split(':');
    const out: number[] = [];
    for (const seg of list) {
      if (!/^[0-9a-f]{1,4}$/.test(seg)) return null;
      out.push(parseInt(seg, 16));
    }
    return out;
  };

  if (doubleColonParts.length === 1) {
    const words = parseSegmentList(doubleColonParts[0]);
    return words && words.length === 8 ? words : null;
  }

  const head = parseSegmentList(doubleColonParts[0]);
  const tailWords = parseSegmentList(doubleColonParts[1]);
  if (!head || !tailWords || head.length + tailWords.length > 7) return null;
  const zeros = new Array(8 - head.length - tailWords.length).fill(0);
  return [...head, ...zeros, ...tailWords];
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const clean = String(rawIp || '')
    .trim()
    .replace(/^\[|\]$/g, '')
    .split('%')[0]
    .toLowerCase();
  if (!clean) return true;

  const octets = parseIpv4Octets(clean);
  if (octets) {
    return isPrivateIpv4Octets(octets);
  }

  const words = expandIpv6ToWords(clean);
  if (!words) return true;

  const allZeroExceptLast =
    words[0] === 0 && words[1] === 0 && words[2] === 0 && words[3] === 0 && words[4] === 0 && words[5] === 0;
  // :: or ::1
  if (allZeroExceptLast && words[6] === 0 && (words[7] === 0 || words[7] === 1)) return true;
  // IPv4-mapped ::ffff:a.b.c.d (also catches ::ffff:7f00:1)
  if (allZeroExceptLast && words[5] === 0xffff) {
    const mapped: [number, number, number, number] = [
      (words[6] >> 8) & 0xff,
      words[6] & 0xff,
      (words[7] >> 8) & 0xff,
      words[7] & 0xff
    ];
    return isPrivateIpv4Octets(mapped);
  }
  // Wait: in ::ffff:a.b.c.d words[5] === 0xffff and words[0..4] === 0
  if (
    words[0] === 0 &&
    words[1] === 0 &&
    words[2] === 0 &&
    words[3] === 0 &&
    words[4] === 0 &&
    words[5] === 0xffff
  ) {
    const mapped: [number, number, number, number] = [
      (words[6] >> 8) & 0xff,
      words[6] & 0xff,
      (words[7] >> 8) & 0xff,
      words[7] & 0xff
    ];
    return isPrivateIpv4Octets(mapped);
  }
  // NAT64 64:ff9b::/96
  if (words[0] === 0x0064 && words[1] === 0xff9b && words[2] === 0 && words[3] === 0 && words[4] === 0 && words[5] === 0) {
    return true;
  }
  // ULA fc00::/7
  if ((words[0] & 0xfe00) === 0xfc00) return true;
  // Link-local fe80::/10
  if ((words[0] & 0xffc0) === 0xfe80) return true;
  // Multicast ff00::/8
  if ((words[0] & 0xff00) === 0xff00) return true;
  // Discard prefix 100::/64
  if (words[0] === 0x0100 && words[1] === 0 && words[2] === 0 && words[3] === 0) return true;
  // Documentation 2001:db8::/32
  if (words[0] === 0x2001 && words[1] === 0x0db8) return true;

  return false;
}

export function isUnsafeHostnameOrIpLiteral(rawHost: string): boolean {
  const host = String(rawHost || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa') ||
    host === 'metadata.google.internal' ||
    host === 'metadata'
  ) {
    return true;
  }

  // Reject single-label hostnames and numeric/hex/octal obfuscated IPv4s (e.g. 2130706433, 0x7f000001, 0177.0.0.1)
  if (!host.includes('.') && !host.includes(':')) return true;
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) return true;

  if (net.isIP(host) !== 0) {
    return isPrivateOrReservedIp(host);
  }

  // Dotted non-standard octal/hex parts like 0177.0.0.1 or 0x7f.1
  const parts = host.split('.');
  if (parts.length >= 2 && parts.length <= 4 && parts.every((p) => /^(0x[0-9a-f]+|0[0-7]*|\d+)$/i.test(p))) {
    return true;
  }

  return false;
}

export type DnsLookupAllFn = (
  hostname: string
) => Promise<Array<{ address: string; family?: number }>>;

const defaultDnsLookupAll: DnsLookupAllFn = async (hostname: string) => {
  const res = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  return Array.isArray(res) ? res : [res];
};

export async function assertSafePublicHttpUrl(
  rawUrl: string,
  lookupFn: DnsLookupAllFn = defaultDnsLookupAll
): Promise<URL> {
  const parsed = new URL(String(rawUrl || '').trim());
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS protocols are permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not permitted.');
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (isUnsafeHostnameOrIpLiteral(host)) {
    throw new Error('Target host is restricted or private.');
  }

  if (net.isIP(host) === 0) {
    const resolved = await lookupFn(host);
    if (!resolved || resolved.length === 0) {
      throw new Error('Unable to resolve hostname.');
    }
    for (const entry of resolved) {
      if (isPrivateOrReservedIp(entry.address)) {
        throw new Error('Resolved IP address belongs to a restricted network range.');
      }
    }
  }
  return parsed;
}

export async function fetchWithSafeRedirects(
  rawUrl: string,
  init: RequestInit = {},
  options: { maxRedirects?: number; lookupFn?: DnsLookupAllFn } = {}
): Promise<globalThis.Response> {
  const maxRedirects = options.maxRedirects ?? 5;
  const lookupFn = options.lookupFn ?? defaultDnsLookupAll;
  let currentUrl = (await assertSafePublicHttpUrl(rawUrl, lookupFn)).toString();

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const reqInit: RequestInit = {
      ...init,
      redirect: 'manual'
    };
    const response = await fetch(currentUrl, reqInit);

    if (
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308
    ) {
      const location = response.headers.get('location');
      if (!location) {
        return response;
      }
      try {
        await response.body?.cancel();
      } catch {}
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = (await assertSafePublicHttpUrl(nextUrl, lookupFn)).toString();
      if ((response.status === 301 || response.status === 302 || response.status === 303) && reqInit.method === 'POST') {
        init = { ...init, method: 'GET', body: undefined };
      }
      continue;
    }

    return response;
  }

  throw new Error('Too many upstream redirects.');
}

// ---------------------------------------------------------------------------
// 4. Upload Magic-Byte Detection & Directory Path Confinement
// ---------------------------------------------------------------------------

export interface DetectedMediaType {
  ext: string;
  mime: string;
  kind: 'image' | 'audio' | 'video';
}

export function detectMagicMediaType(
  buffer: Buffer | Uint8Array | null | undefined,
  declaredKind?: string
): DetectedMediaType | null {
  if (!buffer || buffer.length < 4) return null;
  const b = buffer;

  // JPEG: FF D8 FF
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg', kind: 'image' };
  }
  // PNG: 89 50 4E 47
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    return { ext: 'png', mime: 'image/png', kind: 'image' };
  }
  // GIF: GIF87a / GIF89a
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) {
    return { ext: 'gif', mime: 'image/gif', kind: 'image' };
  }
  // RIFF container: WEBP or WAV
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) {
    if (b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
      return { ext: 'webp', mime: 'image/webp', kind: 'image' };
    }
    if (b[8] === 0x57 && b[9] === 0x41 && b[10] === 0x56 && b[11] === 0x45) {
      return { ext: 'wav', mime: 'audio/wav', kind: 'audio' };
    }
  }
  // WebM / Matroska EBML header: 1A 45 DF A3
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) {
    if (declaredKind === 'audio') {
      return { ext: 'webm', mime: 'audio/webm', kind: 'audio' };
    }
    return { ext: 'webm', mime: 'video/webm', kind: 'video' };
  }
  // Ogg: OggS
  if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) {
    return { ext: 'ogg', mime: 'audio/ogg', kind: 'audio' };
  }
  // FLAC: fLaC
  if (b[0] === 0x66 && b[1] === 0x4c && b[2] === 0x61 && b[3] === 0x43) {
    return { ext: 'flac', mime: 'audio/flac', kind: 'audio' };
  }
  // MP3: ID3 tag or MPEG sync frame (FF FB / FF F3 / FF F2 / FF E3)
  if (
    (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) ||
    (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0)
  ) {
    return { ext: 'mp3', mime: 'audio/mpeg', kind: 'audio' };
  }
  // ISO Base Media File Format (ftyp box at offset 4): MP4, M4A, MOV, AVIF
  if (b.length >= 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = Buffer.from(b.subarray(8, 12)).toString('ascii');
    if (brand === 'avif' || brand === 'avis') {
      return { ext: 'avif', mime: 'image/avif', kind: 'image' };
    }
    if (brand.startsWith('M4A') || declaredKind === 'audio') {
      return { ext: 'm4a', mime: 'audio/mp4', kind: 'audio' };
    }
    if (brand === 'qt  ') {
      return { ext: 'mov', mime: 'video/quicktime', kind: 'video' };
    }
    return { ext: 'mp4', mime: 'video/mp4', kind: 'video' };
  }

  return null;
}

export function resolveConfinedPath(baseDir: string, unsafeEntry: string): string | null {
  const cleanEntry = String(unsafeEntry || '').trim();
  if (!cleanEntry || cleanEntry.includes('\0')) return null;
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, cleanEntry);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    return null;
  }
  return resolvedTarget;
}

// ---------------------------------------------------------------------------
// 5. In-Memory Sliding-Window Rate Limiter
// ---------------------------------------------------------------------------

export interface SlidingRateLimiter {
  check(key: string, now?: number): { allowed: boolean; remaining: number; retryAfterSec: number };
  reset(key?: string): void;
}

export function createSlidingRateLimiter(options: {
  windowMs: number;
  maxAttempts: number;
  maxEntries?: number;
}): SlidingRateLimiter {
  const windowMs = Math.max(1000, options.windowMs);
  const maxAttempts = Math.max(1, options.maxAttempts);
  const maxEntries = Math.max(100, options.maxEntries || 5000);
  const buckets = new Map<string, number[]>();

  return {
    check(key: string, now = Date.now()) {
      const normalizedKey = String(key || 'global').trim() || 'global';
      const cutoff = now - windowMs;
      const prev = buckets.get(normalizedKey) || [];
      const active = prev.filter((ts) => ts > cutoff);

      if (active.length >= maxAttempts) {
        const oldestActive = active[0] || now;
        const retryAfterMs = Math.max(1000, oldestActive + windowMs - now);
        buckets.set(normalizedKey, active);
        return {
          allowed: false,
          remaining: 0,
          retryAfterSec: Math.ceil(retryAfterMs / 1000)
        };
      }

      active.push(now);
      buckets.set(normalizedKey, active);
      if (buckets.size > maxEntries) {
        const firstKey = buckets.keys().next().value;
        if (firstKey !== undefined) buckets.delete(firstKey);
      }

      return {
        allowed: true,
        remaining: Math.max(0, maxAttempts - active.length),
        retryAfterSec: 0
      };
    },

    reset(key?: string) {
      if (key === undefined) {
        buckets.clear();
      } else {
        buckets.delete(String(key || ''));
      }
    }
  };
}
