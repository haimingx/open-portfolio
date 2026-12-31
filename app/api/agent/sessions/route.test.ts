import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  DEFAULT_ANON_COOKIE_NAME,
  InMemorySessionStore,
  createAnonToken,
} from '@/lib/agent-core';
import { setSessionStoreForTesting } from '@/lib/agent-identity';
import {
  DEFAULT_SESSION_IP_LIMIT,
  resetAgentRateLimitForTesting,
} from '@/lib/agent-rate-limit';
import { resetAuthCacheForTesting } from '@/lib/auth';
import { resetDbCacheForTesting } from '@/lib/db';
import { GET as getMe } from '@/app/api/agent/me/route';
import { GET as listSessions } from '@/app/api/agent/sessions/route';
import {
  DELETE as deleteSession,
  GET as getSession,
} from '@/app/api/agent/sessions/[id]/route';
import { GET as authGet, POST as authPost } from '@/app/api/auth/[...all]/route';

const TEST_SECRET = 'route-test-anon-secret';

let store: InMemorySessionStore;

beforeEach(() => {
  vi.stubEnv('AGENT_ANON_SECRET', TEST_SECRET);
  vi.stubEnv('DATABASE_URL', '');
  vi.stubEnv('BETTER_AUTH_SECRET', '');
  vi.stubEnv('KV_REST_API_URL', '');
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
  resetAgentRateLimitForTesting();
  store = new InMemorySessionStore();
  setSessionStoreForTesting(store);
});

afterEach(() => {
  setSessionStoreForTesting(null);
  resetAuthCacheForTesting();
  resetDbCacheForTesting();
  vi.unstubAllEnvs();
});

function withAnonCookie(url: string, anonId: string, init?: RequestInit): Request {
  const token = createAnonToken(anonId, TEST_SECRET);
  const headers = new Headers(init?.headers);
  headers.set('cookie', `${DEFAULT_ANON_COOKIE_NAME}=${encodeURIComponent(token)}`);
  return new Request(url, { ...init, headers });
}

describe('agent session & identity API routes', () => {
  it('returns empty list without touching storage or setting cookies on cookieless GET /api/agent/sessions', async () => {
    const listSpy = vi.spyOn(store, 'listSessions');
    const createSpy = vi.spyOn(store, 'createSession');

    const res = await listSessions(new Request('https://example.com/api/agent/sessions'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sessions: [] });
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(listSpy).not.toHaveBeenCalled();
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('validates query params and lists sessions filtered by scopeKey and limit', async () => {
    const anonActor = { kind: 'anonymous' as const, anonId: 'anon-1' };
    const s1 = await store.createSession({ actor: anonActor, scopeKey: 'wallet:0xaaa', title: 'Wallet A' });
    await store.createSession({ actor: anonActor, scopeKey: 'wallet:0xbbb', title: 'Wallet B' });

    const invalidRes = await listSessions(
      withAnonCookie('https://example.com/api/agent/sessions?limit=999', 'anon-1'),
    );
    expect(invalidRes.status).toBe(400);

    const res = await listSessions(
      withAnonCookie('https://example.com/api/agent/sessions?scopeKey=wallet:0xaaa&limit=10', 'anon-1'),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sessions: Array<{ id: string }> };
    expect(body.sessions.map((s) => s.id)).toEqual([s1.id]);
  });

  it('reads and deletes own session while returning 404 for cross-user or anonymous cookieless access', async () => {
    const owner = { kind: 'anonymous' as const, anonId: 'anon-owner' };
    const session = await store.createSession({ actor: owner, title: 'Private Thread' });
    await store.appendTurn(session.id, owner, [
      {
        id: 'm1',
        role: 'user',
        parts: [{ type: 'text', text: 'secret question' }],
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ]);

    const params = { params: Promise.resolve({ id: session.id }) };

    // Cookieless request -> 404
    const noCookieGet = await getSession(
      new Request(`https://example.com/api/agent/sessions/${session.id}`),
      params,
    );
    expect(noCookieGet.status).toBe(404);

    // Different anonymous user -> 404 (does not leak existence)
    const otherGet = await getSession(
      withAnonCookie(`https://example.com/api/agent/sessions/${session.id}`, 'anon-intruder'),
      params,
    );
    expect(otherGet.status).toBe(404);

    const otherDelete = await deleteSession(
      withAnonCookie(`https://example.com/api/agent/sessions/${session.id}`, 'anon-intruder', {
        method: 'DELETE',
      }),
      params,
    );
    expect(otherDelete.status).toBe(404);

    // Owner GET succeeds with full messages
    const ownerGet = await getSession(
      withAnonCookie(`https://example.com/api/agent/sessions/${session.id}`, 'anon-owner'),
      params,
    );
    expect(ownerGet.status).toBe(200);
    const detail = (await ownerGet.json()) as {
      session: { id: string; title: string };
      messages: Array<{ id: string }>;
    };
    expect(detail.session.id).toBe(session.id);
    expect(detail.messages.map((m) => m.id)).toEqual(['m1']);

    // Owner DELETE succeeds and removes session
    const ownerDelete = await deleteSession(
      withAnonCookie(`https://example.com/api/agent/sessions/${session.id}`, 'anon-owner', {
        method: 'DELETE',
      }),
      params,
    );
    expect(ownerDelete.status).toBe(200);
    expect(await ownerDelete.json()).toEqual({ deleted: true });

    const afterDelete = await getSession(
      withAnonCookie(`https://example.com/api/agent/sessions/${session.id}`, 'anon-owner'),
      params,
    );
    expect(afterDelete.status).toBe(404);
  });

  it('returns actor summary and capability flags from GET /api/agent/me', async () => {
    const cookieless = await getMe(new Request('https://example.com/api/agent/me'));
    expect(cookieless.status).toBe(200);
    expect(await cookieless.json()).toEqual({
      actor: { kind: 'none', authenticated: false },
      persistenceEnabled: false,
      authEnabled: false,
      providers: { google: false, twitter: false },
    });

    const anon = await getMe(withAnonCookie('https://example.com/api/agent/me', 'anon-me'));
    expect(anon.status).toBe(200);
    expect(await anon.json()).toMatchObject({
      actor: { kind: 'anonymous', authenticated: false },
      persistenceEnabled: false,
      authEnabled: false,
    });
  });

  it('returns 503 JSON from /api/auth/[...all] when auth is not configured', async () => {
    const getRes = await authGet(new Request('https://example.com/api/auth/get-session'));
    expect(getRes.status).toBe(503);
    expect(await getRes.json()).toEqual({ error: 'Auth is not configured' });

    const postRes = await authPost(
      new Request('https://example.com/api/auth/sign-in/social', { method: 'POST' }),
    );
    expect(postRes.status).toBe(503);
    expect(await postRes.json()).toEqual({ error: 'Auth is not configured' });
  });

  it('maps session store outages to clean 503 JSON without leaking SQL details and enforces 429 session rate limit', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      vi.spyOn(store, 'listSessions').mockRejectedValueOnce(new Error('SELECT * FROM agent_sessions ECONNREFUSED'));
      const listFail = await listSessions(
        withAnonCookie('https://example.com/api/agent/sessions', 'anon-db-err', {
          headers: { 'x-real-ip': '198.51.100.11' },
        }),
      );
      expect(listFail.status).toBe(503);
      expect(await listFail.json()).toEqual({
        error: 'Session storage is temporarily unavailable.',
      });

      const params = { params: Promise.resolve({ id: 'sess-db-err' }) };
      vi.spyOn(store, 'getSessionWithMessages').mockRejectedValueOnce(new Error('pg timeout'));
      const getFail = await getSession(
        withAnonCookie('https://example.com/api/agent/sessions/sess-db-err', 'anon-db-err', {
          headers: { 'x-real-ip': '198.51.100.11' },
        }),
        params,
      );
      expect(getFail.status).toBe(503);
      expect(await getFail.json()).toEqual({
        error: 'Session storage is temporarily unavailable.',
      });

      vi.spyOn(store, 'deleteSession').mockRejectedValueOnce(new Error('pg timeout'));
      const delFail = await deleteSession(
        withAnonCookie('https://example.com/api/agent/sessions/sess-db-err', 'anon-db-err', {
          method: 'DELETE',
          headers: { 'x-real-ip': '198.51.100.11' },
        }),
        params,
      );
      expect(delFail.status).toBe(503);
      expect(await delFail.json()).toEqual({
        error: 'Session storage is temporarily unavailable.',
      });

      // Exhaust 60/min session IP limit on a fresh IP -> 61st returns 429 with Retry-After
      for (let i = 0; i < DEFAULT_SESSION_IP_LIMIT; i += 1) {
        const okRes = await listSessions(
          new Request('https://example.com/api/agent/sessions', {
            headers: { 'x-real-ip': '198.51.100.77' },
          }),
        );
        expect(okRes.status).toBe(200);
      }
      const limited = await listSessions(
        new Request('https://example.com/api/agent/sessions', {
          headers: { 'x-real-ip': '198.51.100.77' },
        }),
      );
      expect(limited.status).toBe(429);
      expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    } finally {
      errSpy.mockRestore();
    }
  });
});
