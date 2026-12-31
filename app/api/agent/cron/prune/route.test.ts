import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { InMemorySessionStore } from '@/lib/agent-core';
import { setSessionStoreForTesting } from '@/lib/agent-identity';
import { resetDbCacheForTesting } from '@/lib/db';
import { GET } from './route';

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', '');
  vi.stubEnv('DATABASE_URL', '');
  vi.stubEnv('DATABASE_URL_POOLED', '');
  vi.stubEnv('POSTGRES_URL', '');
});

afterEach(() => {
  setSessionStoreForTesting(null);
  resetDbCacheForTesting();
  vi.unstubAllEnvs();
});

describe('GET /api/agent/cron/prune', () => {
  it('returns 401 when CRON_SECRET is unset, header is missing, or token mismatches', async () => {
    const noEnvRes = await GET(
      new Request('https://example.com/api/agent/cron/prune', {
        headers: { authorization: 'Bearer any-token' },
      }),
    );
    expect(noEnvRes.status).toBe(401);

    vi.stubEnv('CRON_SECRET', 'top-secret-cron-token');

    const noHdrRes = await GET(new Request('https://example.com/api/agent/cron/prune'));
    expect(noHdrRes.status).toBe(401);

    const wrongSchemeRes = await GET(
      new Request('https://example.com/api/agent/cron/prune', {
        headers: { authorization: 'Basic top-secret-cron-token' },
      }),
    );
    expect(wrongSchemeRes.status).toBe(401);

    const wrongTokenRes = await GET(
      new Request('https://example.com/api/agent/cron/prune', {
        headers: { authorization: 'Bearer wrong-token' },
      }),
    );
    expect(wrongTokenRes.status).toBe(401);
  });

  it('skips cleanly when DATABASE_URL is not configured', async () => {
    vi.stubEnv('CRON_SECRET', 'top-secret-cron-token');

    const res = await GET(
      new Request('https://example.com/api/agent/cron/prune', {
        headers: { authorization: 'Bearer top-secret-cron-token' },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      skipped: 'database-not-configured',
      prunedCount: 0,
    });
  });

  it('prunes expired anonymous sessions (30 days) and maps DB errors to clean 503 JSON', async () => {
    vi.stubEnv('CRON_SECRET', 'top-secret-cron-token');
    vi.stubEnv('DATABASE_URL', 'postgres://user:pass@localhost:5432/openportfolio');

    const pruneSpy = vi.fn().mockResolvedValueOnce({ deletedCount: 7 });
    const mockStore = Object.assign(new InMemorySessionStore(), {
      pruneExpiredAnonymousSessions: pruneSpy,
    });
    setSessionStoreForTesting(mockStore);

    const okRes = await GET(
      new Request('https://example.com/api/agent/cron/prune', {
        headers: { authorization: 'Bearer top-secret-cron-token' },
      }),
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ ok: true, prunedCount: 7 });
    expect(pruneSpy).toHaveBeenCalledWith(30);

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      pruneSpy.mockRejectedValueOnce(new Error('relation agent_sessions locked'));
      const failRes = await GET(
        new Request('https://example.com/api/agent/cron/prune', {
          headers: { authorization: 'Bearer top-secret-cron-token' },
        }),
      );
      expect(failRes.status).toBe(503);
      expect(await failRes.json()).toEqual({
        error: 'Session storage is temporarily unavailable.',
      });
    } finally {
      errSpy.mockRestore();
    }
  });
});
