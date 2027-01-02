import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  DEFAULT_ANON_COOKIE_NAME,
  InMemorySessionStore,
  createAnonToken,
  parseCookieHeader,
  verifyAnonToken,
} from '@/lib/agent-core';
import {
  getSessionStore,
  resolveAnonymousPageActor,
  resolveAnonymousPageActorFromCookieValue,
  resolveRequestActor,
  setSessionStoreForTesting,
  type AuthSessionReader,
} from '@/lib/agent-identity';
import { getAuth, getAuthCapabilities, resetAuthCacheForTesting } from '@/lib/auth';
import { isDatabaseConfigured, resetDbCacheForTesting, resolveDatabaseUrl } from '@/lib/db';

const TEST_SECRET = 'phase2-test-hmac-secret-key';

afterEach(() => {
  setSessionStoreForTesting(null);
  resetAuthCacheForTesting();
  resetDbCacheForTesting();
  vi.unstubAllEnvs();
});

describe('agent-identity and auth capabilities', () => {
  it('degrades gracefully without DATABASE_URL or OAuth credentials', () => {
    const emptyEnv: Record<string, string | undefined> = {};

    expect(getAuth(emptyEnv)).toBeNull();
    expect(getAuthCapabilities(emptyEnv)).toEqual({
      persistenceEnabled: false,
      authEnabled: false,
      providers: { google: false, twitter: false },
    });

    const store = getSessionStore(emptyEnv);
    expect(store).toBeInstanceOf(InMemorySessionStore);
  });

  it('resolves Postgres URL with priority DATABASE_URL_POOLED > DATABASE_URL > POSTGRES_URL', () => {
    expect(resolveDatabaseUrl({})).toBeNull();
    expect(isDatabaseConfigured({})).toBe(false);

    expect(
      resolveDatabaseUrl({
        POSTGRES_URL: 'postgres://direct-pg/db',
      }),
    ).toBe('postgres://direct-pg/db');

    expect(
      resolveDatabaseUrl({
        DATABASE_URL: 'postgres://direct-db/db',
        POSTGRES_URL: 'postgres://direct-pg/db',
      }),
    ).toBe('postgres://direct-db/db');

    expect(
      resolveDatabaseUrl({
        DATABASE_URL_POOLED: 'postgres://pooled.db.prisma.io:5432/postgres?sslmode=require',
        DATABASE_URL: 'postgres://db.prisma.io:5432/postgres?sslmode=require',
        POSTGRES_URL: 'postgres://direct-pg/db',
      }),
    ).toBe('postgres://pooled.db.prisma.io:5432/postgres?sslmode=require');

    expect(
      getAuthCapabilities({
        DATABASE_URL_POOLED: 'postgres://pooled.db.prisma.io:5432/postgres?sslmode=require',
        BETTER_AUTH_SECRET: 'secret',
      }),
    ).toEqual({
      persistenceEnabled: true,
      authEnabled: true,
      providers: { google: false, twitter: false },
    });
  });

  it('reports configured persistence and OAuth providers accurately', () => {
    const caps = getAuthCapabilities({
      DATABASE_URL: 'postgres://user:pass@ep-demo.neon.tech/neondb',
      BETTER_AUTH_SECRET: 'secret-value',
      GOOGLE_CLIENT_ID: 'gid',
      GOOGLE_CLIENT_SECRET: 'gsec',
      TWITTER_CLIENT_ID: 'tid',
      // Missing TWITTER_CLIENT_SECRET keeps twitter disabled
    });

    expect(caps).toEqual({
      persistenceEnabled: true,
      authEnabled: true,
      providers: { google: true, twitter: false },
    });
  });

  it('enforces lazy anonymous issuance: false returns null with no Set-Cookie, true mints signed cookie', async () => {
    const store = new InMemorySessionStore();
    const env = { AGENT_ANON_SECRET: TEST_SECRET };
    const req = new Request('https://example.com/api/agent/sessions');

    const readResult = await resolveRequestActor(req, {
      issueAnonIfMissing: false,
      sessionStore: store,
      auth: null,
      env,
    });
    expect(readResult.actor).toBeNull();
    expect(readResult.setCookieHeaders).toEqual([]);

    const writeResult = await resolveRequestActor(req, {
      issueAnonIfMissing: true,
      sessionStore: store,
      auth: null,
      env,
    });
    expect(writeResult.actor?.kind).toBe('anonymous');
    expect(writeResult.setCookieHeaders).toHaveLength(1);

    const issuedCookieHeader = writeResult.setCookieHeaders[0];
    expect(issuedCookieHeader).toContain(`${DEFAULT_ANON_COOKIE_NAME}=`);
    expect(issuedCookieHeader).toContain('HttpOnly');
    expect(issuedCookieHeader).toContain('SameSite=Lax');

    const rawToken = parseCookieHeader(issuedCookieHeader.split(';')[0], DEFAULT_ANON_COOKIE_NAME);
    const verified = verifyAnonToken(rawToken, TEST_SECRET);
    expect(verified?.anonId).toBe(
      writeResult.actor?.kind === 'anonymous' ? writeResult.actor.anonId : null,
    );
  });

  it('verifies existing anonymous cookie and rejects tampered cookies cleanly', async () => {
    const store = new InMemorySessionStore();
    const env = { AGENT_ANON_SECRET: TEST_SECRET };
    const token = createAnonToken('anon-valid-42', TEST_SECRET);

    const validReq = new Request('https://example.com/api/agent/sessions', {
      headers: { cookie: `${DEFAULT_ANON_COOKIE_NAME}=${encodeURIComponent(token)}` },
    });
    const validRes = await resolveRequestActor(validReq, {
      issueAnonIfMissing: false,
      sessionStore: store,
      auth: null,
      env,
    });
    expect(validRes.actor).toEqual({ kind: 'anonymous', anonId: 'anon-valid-42' });
    expect(validRes.setCookieHeaders).toEqual([]);

    const tamperedReq = new Request('https://example.com/api/agent/sessions', {
      headers: { cookie: `${DEFAULT_ANON_COOKIE_NAME}=v1.tampered.123.bad` },
    });
    const tamperedRes = await resolveRequestActor(tamperedReq, {
      issueAnonIfMissing: false,
      sessionStore: store,
      auth: null,
      env,
    });
    expect(tamperedRes.actor).toBeNull();
  });

  it('returns authenticated actor and runs idempotent fallback merge + clears anon cookie', async () => {
    const store = new InMemorySessionStore();
    const env = { AGENT_ANON_SECRET: TEST_SECRET };

    // Create an anonymous session prior to login
    const anonSession = await store.createSession({
      actor: { kind: 'anonymous', anonId: 'anon-pre-login' },
      title: 'Before Login',
    });

    const mockAuth: AuthSessionReader = {
      api: {
        getSession: vi.fn().mockResolvedValue({
          user: {
            id: 'user-oauth-1',
            name: 'Alice',
            email: 'alice@example.com',
            image: null,
          },
        }),
      },
    };

    const anonToken = createAnonToken('anon-pre-login', TEST_SECRET);
    const req = new Request('https://example.com/api/agent/me', {
      headers: { cookie: `${DEFAULT_ANON_COOKIE_NAME}=${encodeURIComponent(anonToken)}` },
    });

    const resolved = await resolveRequestActor(req, {
      issueAnonIfMissing: false,
      sessionStore: store,
      auth: mockAuth,
      env,
    });

    expect(resolved.actor).toEqual({
      kind: 'authenticated',
      userId: 'user-oauth-1',
      anonId: 'anon-pre-login',
    });
    expect(resolved.user).toEqual({
      id: 'user-oauth-1',
      name: 'Alice',
      email: 'alice@example.com',
      image: null,
    });
    expect(resolved.mergedAnonymousCount).toBe(1);
    expect(resolved.setCookieHeaders).toHaveLength(1);
    expect(resolved.setCookieHeaders[0]).toContain(`${DEFAULT_ANON_COOKIE_NAME}=`);
    expect(resolved.setCookieHeaders[0]).toContain('Max-Age=0');

    // Session is now owned by the authenticated user
    const owned = await store.listSessions({ kind: 'authenticated', userId: 'user-oauth-1' });
    expect(owned.map((s) => s.id)).toEqual([anonSession.id]);

    // Calling again with the same cookie is idempotent (mergedAnonymousCount === 0)
    const second = await resolveRequestActor(req, {
      issueAnonIfMissing: false,
      sessionStore: store,
      auth: mockAuth,
      env,
    });
    expect(second.mergedAnonymousCount).toBe(0);
  });

  it('keeps authenticated actor and preserves anon cookie for retry if mergeAnonymousOwner fails', async () => {
    const store = new InMemorySessionStore();
    vi.spyOn(store, 'mergeAnonymousOwner').mockRejectedValueOnce(new Error('DB connection reset'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const env = { AGENT_ANON_SECRET: TEST_SECRET };
      const mockAuth: AuthSessionReader = {
        api: {
          getSession: vi.fn().mockResolvedValue({
            user: {
              id: 'user-oauth-2',
              name: 'Bob',
              email: 'bob@example.com',
              image: null,
            },
          }),
        },
      };

      const anonToken = createAnonToken('anon-retry-me', TEST_SECRET);
      const req = new Request('https://example.com/api/agent/sessions', {
        headers: { cookie: `${DEFAULT_ANON_COOKIE_NAME}=${encodeURIComponent(anonToken)}` },
      });

      const resolved = await resolveRequestActor(req, {
        issueAnonIfMissing: false,
        sessionStore: store,
        auth: mockAuth,
        env,
      });

      // Must NOT downgrade to anonymous
      expect(resolved.actor).toEqual({
        kind: 'authenticated',
        userId: 'user-oauth-2',
        anonId: 'anon-retry-me',
      });
      expect(resolved.user?.id).toBe('user-oauth-2');
      expect(resolved.mergedAnonymousCount).toBe(0);
      // Anon cookie is left intact so the next request retries the idempotent merge
      expect(resolved.setCookieHeaders).toEqual([]);
      expect(errSpy).toHaveBeenCalled();
    } finally {
      errSpy.mockRestore();
    }
  });

  it('resolves and lazily issues signed anonymous page cookies cleanly without Better Auth', () => {
    const env = { AGENT_ANON_SECRET: TEST_SECRET };
    const cookieless = new Request('https://example.com/api/pages');

    expect(
      resolveAnonymousPageActor(cookieless, { issueAnonIfMissing: false, env }),
    ).toEqual({ anonId: null, setCookieHeaders: [] });

    const issued = resolveAnonymousPageActor(cookieless, { issueAnonIfMissing: true, env });
    expect(issued.anonId).toBeTruthy();
    expect(issued.setCookieHeaders).toHaveLength(1);
    expect(issued.setCookieHeaders[0]).toContain(`${DEFAULT_ANON_COOKIE_NAME}=`);
    expect(issued.setCookieHeaders[0]).toContain('HttpOnly');

    const raw = parseCookieHeader(issued.setCookieHeaders[0].split(';')[0], DEFAULT_ANON_COOKIE_NAME);
    const verified = verifyAnonToken(raw, TEST_SECRET);
    expect(verified?.anonId).toBe(issued.anonId);

    const existingReq = new Request('https://example.com/api/pages', {
      headers: { cookie: `${DEFAULT_ANON_COOKIE_NAME}=${encodeURIComponent(raw!)}` },
    });
    expect(
      resolveAnonymousPageActor(existingReq, { issueAnonIfMissing: false, env }),
    ).toEqual({ anonId: issued.anonId, setCookieHeaders: [] });

    expect(resolveAnonymousPageActorFromCookieValue(raw, { env })).toBe(issued.anonId);
    expect(resolveAnonymousPageActorFromCookieValue(undefined, { env })).toBeNull();
    expect(resolveAnonymousPageActorFromCookieValue('v1.tampered.123.bad', { env })).toBeNull();
  });
});
