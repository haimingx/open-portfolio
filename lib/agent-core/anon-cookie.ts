import { createHmac, timingSafeEqual } from 'node:crypto';

export const DEFAULT_ANON_COOKIE_NAME = 'agent_anon_id';
export const DEFAULT_ANON_MAX_AGE_SECONDS = 90 * 24 * 60 * 60;

const TOKEN_VERSION = 'v1';
const MAX_CLOCK_SKEW_SECONDS = 300;

export interface VerifiedAnonToken {
  anonId: string;
  issuedAt: number;
}

export interface AnonCookieOptions {
  name?: string;
  maxAge?: number;
  path?: string;
  sameSite?: 'Lax' | 'Strict' | 'None';
  httpOnly?: boolean;
  secure?: boolean;
  domain?: string;
}

function signPayload(payload: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(payload).digest();
}

export function createAnonToken(anonId: string, secret: string, nowMs = Date.now()): string {
  if (!anonId || !anonId.trim()) {
    throw new Error('anonId must be a non-empty string.');
  }
  if (!secret) {
    throw new Error('secret must be a non-empty string.');
  }
  const issuedAtSec = Math.floor(nowMs / 1000);
  const encodedId = Buffer.from(anonId, 'utf8').toString('base64url');
  const payload = `${TOKEN_VERSION}.${encodedId}.${issuedAtSec}`;
  const sig = signPayload(payload, secret).toString('base64url');
  return `${payload}.${sig}`;
}

export function verifyAnonToken(
  token: string | null | undefined,
  secret: string,
  maxAgeSeconds = DEFAULT_ANON_MAX_AGE_SECONDS,
  nowMs = Date.now(),
): VerifiedAnonToken | null {
  if (!token || !secret) return null;

  const parts = token.split('.');
  if (parts.length !== 4) return null;
  const [version, encodedId, issuedAtRaw, providedSig] = parts;

  if (version !== TOKEN_VERSION || !encodedId || !providedSig) return null;
  if (!/^\d+$/.test(issuedAtRaw)) return null;

  const issuedAtSec = Number(issuedAtRaw);
  if (!Number.isSafeInteger(issuedAtSec) || issuedAtSec < 0) return null;

  const payload = `${version}.${encodedId}.${issuedAtRaw}`;
  const expectedDigest = signPayload(payload, secret);

  let providedDigest: Buffer;
  try {
    providedDigest = Buffer.from(providedSig, 'base64url');
  } catch {
    return null;
  }

  if (providedDigest.length !== expectedDigest.length) return null;
  if (!timingSafeEqual(providedDigest, expectedDigest)) return null;
  // Reject non-canonical base64url trailing-bit variants of the signature.
  if (providedDigest.toString('base64url') !== providedSig) return null;

  const nowSec = Math.floor(nowMs / 1000);
  const ageSeconds = nowSec - issuedAtSec;
  if (ageSeconds > maxAgeSeconds || ageSeconds < -MAX_CLOCK_SKEW_SECONDS) {
    return null;
  }

  let anonId: string;
  try {
    anonId = Buffer.from(encodedId, 'base64url').toString('utf8');
  } catch {
    return null;
  }
  if (!anonId || !anonId.trim()) return null;

  return { anonId, issuedAt: issuedAtSec * 1000 };
}

export function parseCookieHeader(
  cookieHeader: string | null | undefined,
  name = DEFAULT_ANON_COOKIE_NAME,
): string | null {
  if (!cookieHeader || !name) return null;

  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = pair.slice(0, eqIndex).trim();
    if (key !== name) continue;
    const rawValue = pair.slice(eqIndex + 1).trim();
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }
  return null;
}

export function serializeAnonCookie(token: string, options: AnonCookieOptions = {}): string {
  const {
    name = DEFAULT_ANON_COOKIE_NAME,
    maxAge = DEFAULT_ANON_MAX_AGE_SECONDS,
    path = '/',
    sameSite = 'Lax',
    httpOnly = true,
    secure = process.env.NODE_ENV === 'production',
    domain,
  } = options;

  const segments = [`${name}=${encodeURIComponent(token)}`, `Path=${path}`];
  if (maxAge !== undefined) segments.push(`Max-Age=${Math.max(0, Math.floor(maxAge))}`);
  if (domain) segments.push(`Domain=${domain}`);
  if (httpOnly) segments.push('HttpOnly');
  if (secure) segments.push('Secure');
  segments.push(`SameSite=${sameSite}`);

  return segments.join('; ');
}
