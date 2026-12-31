import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  DEFAULT_CHAT_ACTOR_LIMIT,
  DEFAULT_CHAT_IP_LIMIT,
  DEFAULT_RATE_WINDOW_MS,
  DEFAULT_SESSION_IP_LIMIT,
  assertSameOrigin,
  checkAgentRateLimit,
  checkSessionRateLimit,
  extractClientIp,
  resetAgentRateLimitForTesting,
} from './agent-rate-limit';

beforeEach(() => {
  vi.stubEnv('KV_REST_API_URL', '');
  vi.stubEnv('KV_REST_API_TOKEN', '');
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
  resetAgentRateLimitForTesting();
});

describe('agent-rate-limit & origin guards', () => {
  it('enforces default chat thresholds (actor 10/min, IP 20/min)', async () => {
    expect(DEFAULT_CHAT_ACTOR_LIMIT).toBe(10);
    expect(DEFAULT_CHAT_IP_LIMIT).toBe(20);
    expect(DEFAULT_RATE_WINDOW_MS).toBe(60_000);

    const start = 1_700_000_000_000;
    // Actor 1 allowed for 10 requests, blocked on the 11th
    for (let i = 0; i < 10; i += 1) {
      expect(
        await checkAgentRateLimit({ ip: '198.51.100.1', actorKey: 'a:actor1', nowMs: start + i * 100 }),
      ).toEqual({ allowed: true, retryAfterSec: 0 });
    }
    const actorBlocked = await checkAgentRateLimit({
      ip: '198.51.100.1',
      actorKey: 'a:actor1',
      nowMs: start + 1500,
    });
    expect(actorBlocked.allowed).toBe(false);
    expect(actorBlocked.reason).toBe('actor');

    // Note: actorBlocked above already consumed the 11th IP slot; 9 more distinct actors reach 20, 21st hits IP limit
    for (let i = 0; i < 9; i += 1) {
      expect(
        await checkAgentRateLimit({
          ip: '198.51.100.1',
          actorKey: `a:other-${i}`,
          nowMs: start + 2000 + i * 100,
        }),
      ).toEqual({ allowed: true, retryAfterSec: 0 });
    }
    const ipBlocked = await checkAgentRateLimit({
      ip: '198.51.100.1',
      actorKey: 'a:overflow',
      nowMs: start + 4000,
    });
    expect(ipBlocked.allowed).toBe(false);
    expect(ipBlocked.reason).toBe('ip');
    expect(ipBlocked.retryAfterSec).toBeGreaterThan(0);
  });

  it('enforces per-IP and per-actor limits and recovers after window elapses', async () => {
    const start = 1_700_000_000_000;

    // Actor limit = 2, IP limit = 5
    expect(
      await checkAgentRateLimit({ ip: '1.2.3.4', actorKey: 'a:1', ipLimit: 5, actorLimit: 2, windowMs: 60_000, nowMs: start }),
    ).toEqual({ allowed: true, retryAfterSec: 0 });
    expect(
      await checkAgentRateLimit({ ip: '1.2.3.4', actorKey: 'a:1', ipLimit: 5, actorLimit: 2, windowMs: 60_000, nowMs: start + 1000 }),
    ).toEqual({ allowed: true, retryAfterSec: 0 });

    const blockedActor = await checkAgentRateLimit({
      ip: '1.2.3.4',
      actorKey: 'a:1',
      ipLimit: 5,
      actorLimit: 2,
      windowMs: 60_000,
      nowMs: start + 2000,
    });
    expect(blockedActor.allowed).toBe(false);
    expect(blockedActor.reason).toBe('actor');
    expect(blockedActor.retryAfterSec).toBeGreaterThan(0);

    // Different actor on same IP hits IP limit after remaining budget
    await checkAgentRateLimit({ ip: '1.2.3.4', actorKey: 'a:2', ipLimit: 5, actorLimit: 5, windowMs: 60_000, nowMs: start + 3000 });
    await checkAgentRateLimit({ ip: '1.2.3.4', actorKey: 'a:3', ipLimit: 5, actorLimit: 5, windowMs: 60_000, nowMs: start + 4000 });
    const blockedIp = await checkAgentRateLimit({
      ip: '1.2.3.4',
      actorKey: 'a:4',
      ipLimit: 5,
      actorLimit: 5,
      windowMs: 60_000,
      nowMs: start + 5000,
    });
    expect(blockedIp.allowed).toBe(false);
    expect(blockedIp.reason).toBe('ip');

    // After window elapses, requests are allowed again
    expect(
      await checkAgentRateLimit({
        ip: '1.2.3.4',
        actorKey: 'a:1',
        ipLimit: 5,
        actorLimit: 2,
        windowMs: 60_000,
        nowMs: start + 61_000,
      }),
    ).toEqual({ allowed: true, retryAfterSec: 0 });
  });

  it('prioritizes edge-authoritative headers over spoofed x-forwarded-for and falls back cleanly', () => {
    expect(
      extractClientIp(
        new Request('https://example.com/api/agent/chat', {
          headers: {
            'x-forwarded-for': '198.51.100.250',
            'x-vercel-forwarded-for': '203.0.113.1, 10.0.0.1',
          },
        }),
      ),
    ).toBe('203.0.113.1');
    expect(
      extractClientIp(
        new Request('https://example.com/api/agent/chat', {
          headers: {
            'x-forwarded-for': '198.51.100.250',
            'cf-connecting-ip': '203.0.113.2',
          },
        }),
      ),
    ).toBe('203.0.113.2');
    expect(
      extractClientIp(
        new Request('https://example.com/api/agent/chat', {
          headers: {
            'x-forwarded-for': '198.51.100.250',
            'x-real-ip': '198.51.100.7',
          },
        }),
      ),
    ).toBe('198.51.100.7');
    expect(
      extractClientIp(
        new Request('https://example.com/api/agent/chat', {
          headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' },
        }),
      ),
    ).toBe('203.0.113.9');
  });

  it('enforces session IP rate limit (60/min) independently from chat IP budget', async () => {
    expect(DEFAULT_SESSION_IP_LIMIT).toBe(60);
    const start = 1_700_000_000_000;

    for (let i = 0; i < 60; i += 1) {
      expect(await checkSessionRateLimit({ ip: '198.51.100.55', nowMs: start + i * 10 })).toEqual({
        allowed: true,
        retryAfterSec: 0,
      });
    }
    const blocked = await checkSessionRateLimit({ ip: '198.51.100.55', nowMs: start + 1000 });
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toBe('ip');
    expect(blocked.retryAfterSec).toBeGreaterThan(0);

    // Chat limit for the same IP remains unaffected
    expect(
      await checkAgentRateLimit({ ip: '198.51.100.55', actorKey: 'a:fresh', nowMs: start + 1000 }),
    ).toEqual({ allowed: true, retryAfterSec: 0 });
  });

  it('validates Origin header against request host and rejects cross-origin requests', () => {
    expect(assertSameOrigin(new Request('https://openportfolio.io/api/agent/chat'))).toBe(true);
    expect(
      assertSameOrigin(
        new Request('https://openportfolio.io/api/agent/chat', {
          headers: { origin: 'https://openportfolio.io' },
        }),
      ),
    ).toBe(true);
    expect(
      assertSameOrigin(
        new Request('https://internal.local/api/agent/chat', {
          headers: { origin: 'https://openportfolio.io', 'x-forwarded-host': 'openportfolio.io' },
        }),
      ),
    ).toBe(true);
    expect(
      assertSameOrigin(
        new Request('https://openportfolio.io/api/agent/chat', {
          headers: { origin: 'https://evil.phish' },
        }),
      ),
    ).toBe(false);
  });
});
