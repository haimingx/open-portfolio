import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ANON_COOKIE_NAME,
  createAnonToken,
  parseCookieHeader,
  serializeAnonCookie,
  verifyAnonToken,
} from './anon-cookie';

const SECRET = 'super-secret-signing-key-for-tests';
const BASE_NOW = 1_700_000_000_000;

describe('anon-cookie', () => {
  it('signs and verifies a valid anonymous token', () => {
    const token = createAnonToken('anon_user_123', SECRET, BASE_NOW);
    const verified = verifyAnonToken(token, SECRET, 3600, BASE_NOW + 60_000);

    expect(verified).toEqual({
      anonId: 'anon_user_123',
      issuedAt: Math.floor(BASE_NOW / 1000) * 1000,
    });
  });

  it('rejects tampered payloads, forged signatures, wrong secrets, and malformed tokens', () => {
    const token = createAnonToken('anon_user_123', SECRET, BASE_NOW);
    const [ver, encodedId, issuedAt, sig] = token.split('.');

    // Tamper with payload id
    const forgedId = Buffer.from('anon_attacker', 'utf8').toString('base64url');
    expect(verifyAnonToken(`${ver}.${forgedId}.${issuedAt}.${sig}`, SECRET, 3600, BASE_NOW)).toBeNull();

    // Tamper with timestamp
    expect(verifyAnonToken(`${ver}.${encodedId}.${Number(issuedAt) + 1}.${sig}`, SECRET, 3600, BASE_NOW)).toBeNull();

    // Tamper with signature
    const flippedSig = sig.slice(0, -1) + (sig.endsWith('a') ? 'b' : 'a');
    expect(verifyAnonToken(`${ver}.${encodedId}.${issuedAt}.${flippedSig}`, SECRET, 3600, BASE_NOW)).toBeNull();

    // Wrong secret
    expect(verifyAnonToken(token, 'wrong-secret', 3600, BASE_NOW)).toBeNull();

    // Malformed / empty
    expect(verifyAnonToken('', SECRET, 3600, BASE_NOW)).toBeNull();
    expect(verifyAnonToken('not-a-valid-token', SECRET, 3600, BASE_NOW)).toBeNull();
    expect(verifyAnonToken('v2.abc.123.def', SECRET, 3600, BASE_NOW)).toBeNull();
  });

  it('rejects expired tokens', () => {
    const token = createAnonToken('anon_exp', SECRET, BASE_NOW);
    expect(verifyAnonToken(token, SECRET, 60, BASE_NOW + 60_000)).not.toBeNull();
    expect(verifyAnonToken(token, SECRET, 60, BASE_NOW + 61_000)).toBeNull();
  });

  it('parses and serializes HttpOnly SameSite=Lax cookies safely', () => {
    const token = createAnonToken('anon_cookie_1', SECRET, BASE_NOW);
    const setCookie = serializeAnonCookie(token, { secure: true, maxAge: 86_400 });

    expect(setCookie).toContain(`${DEFAULT_ANON_COOKIE_NAME}=`);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('Max-Age=86400');

    const header = `theme=dark; ${DEFAULT_ANON_COOKIE_NAME}=${encodeURIComponent(token)}; other=1`;
    expect(parseCookieHeader(header, DEFAULT_ANON_COOKIE_NAME)).toBe(token);
    expect(parseCookieHeader(header, 'missing')).toBeNull();
    expect(parseCookieHeader(null, DEFAULT_ANON_COOKIE_NAME)).toBeNull();
  });
});
