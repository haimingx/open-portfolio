import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { InMemorySessionStore } from '@/lib/agent-core';
import { setSessionStoreForTesting } from '@/lib/agent-identity';
import { resetDbCacheForTesting } from '@/lib/db';
import {
  InMemoryPortfolioPageStore,
  setPortfolioPageStoreForTesting,
} from '@/lib/portfolio-pages/store';
import { GET } from './route';

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', '');
  vi.stubEnv('DATABASE_URL', '');
  vi.stubEnv('DATABASE_URL_POOLED', '');
  vi.stubEnv('POSTGRES_URL', '');
});

afterEach(() => {
  setSessionStoreForTesting(null);
  setPortfolioPageStoreForTesting(null);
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
      prunedPagesCount: 0,
    });
  });

  it('prunes expired anonymous sessions and portfolio pages, tolerates unmigrated table, and maps DB errors to 503', async () => {
    vi.stubEnv('CRON_SECRET', 'top-secret-cron-token');
    vi.stubEnv('DATABASE_URL', 'postgres://user:pass@localhost:5432/openportfolio');

    const pruneSpy = vi.fn().mockResolvedValueOnce({ deletedCount: 7 });
    const mockStore = Object.assign(new InMemorySessionStore(), {
      pruneExpiredAnonymousSessions: pruneSpy,
    });
    setSessionStoreForTesting(mockStore);

    const prunePagesSpy = vi.fn().mockResolvedValueOnce({ deletedCount: 4 });
    const mockPageStore = Object.assign(new InMemoryPortfolioPageStore(), {
      pruneExpiredAnonymousPages: prunePagesSpy,
    });
    setPortfolioPageStoreForTesting(mockPageStore);

    const okRes = await GET(
      new Request('https://example.com/api/agent/cron/prune', {
        headers: { authorization: 'Bearer top-secret-cron-token' },
      }),
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ ok: true, prunedCount: 7, prunedPagesCount: 4 });
    expect(pruneSpy).toHaveBeenCalledWith(30);
    expect(prunePagesSpy).toHaveBeenCalledTimes(1);

    // Unmigrated portfolio_pages relation (42P01) still allows session prune to succeed cleanly
    pruneSpy.mockResolvedValueOnce({ deletedCount: 2 });
    prunePagesSpy.mockRejectedValueOnce(
      Object.assign(new Error('relation "portfolio_pages" does not exist'), { code: '42P01' }),
    );
    const unmigratedRes = await GET(
      new Request('https://example.com/api/agent/cron/prune', {
        headers: { authorization: 'Bearer top-secret-cron-token' },
      }),
    );
    expect(unmigratedRes.status).toBe(200);
    expect(await unmigratedRes.json()).toEqual({ ok: true, prunedCount: 2, prunedPagesCount: 0 });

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
