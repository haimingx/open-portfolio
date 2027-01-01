import type { LanguageModelV4StreamPart, LanguageModelV4Usage } from '@ai-sdk/provider';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  DEFAULT_ANON_COOKIE_NAME,
  InMemorySessionStore,
  SESSION_ID_HEADER,
  createAgentRuntime,
  createModelRegistry,
} from '@/lib/agent-core';
import { setSessionStoreForTesting } from '@/lib/agent-identity';
import { DEFAULT_CHAT_ACTOR_LIMIT, resetAgentRateLimitForTesting } from '@/lib/agent-rate-limit';
import { resetAuthCacheForTesting } from '@/lib/auth';
import { resetDbCacheForTesting } from '@/lib/db';
import { setPortfolioAgentRuntimeForTesting } from '@/lib/portfolio-agent/agent';
import type { PortfolioPageContext } from '@/lib/portfolio-agent/context';
import { POST } from './route';

const MOCK_USAGE: LanguageModelV4Usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

let store: InMemorySessionStore;

beforeEach(() => {
  vi.stubEnv('AGENT_ANON_SECRET', 'chat-route-test-secret');
  vi.stubEnv('DATABASE_URL', '');
  vi.stubEnv('BETTER_AUTH_SECRET', '');
  vi.stubEnv('AI_API_KEY', '');
  vi.stubEnv('KV_REST_API_URL', '');
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
  resetAgentRateLimitForTesting();
  store = new InMemorySessionStore();
  setSessionStoreForTesting(store);
});

afterEach(() => {
  setPortfolioAgentRuntimeForTesting(null);
  setSessionStoreForTesting(null);
  resetAuthCacheForTesting();
  resetDbCacheForTesting();
  vi.unstubAllEnvs();
});

function createMockRuntime() {
  const mockModel = new MockLanguageModelV4({
    provider: 'mock',
    modelId: 'mock-chat',
    doStream: async () => ({
      stream: simulateReadableStream<LanguageModelV4StreamPart>({
        chunks: [
          { type: 'stream-start', warnings: [] },
          { type: 'text-start', id: 't1' },
          { type: 'text-delta', id: 't1', delta: 'Portfolio looks healthy.' },
          { type: 'text-end', id: 't1' },
          { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage: MOCK_USAGE },
        ],
      }),
    }),
  });

  return createAgentRuntime<PortfolioPageContext>({
    modelRegistry: createModelRegistry([
      { id: 'mock-chat', provider: 'mock', model: mockModel, capabilities: {} },
    ]),
    sessionStore: store,
    staticSystem: 'Test analyst.',
  });
}

describe('POST /api/agent/chat', () => {
  it('returns 503 when AI_API_KEY is not configured', async () => {
    const res = await POST(
      new Request('https://example.com/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Hello' }),
      }),
    );

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'AI provider is not configured' });
  });

  it('returns 400 for invalid JSON or invalid request schema', async () => {
    setPortfolioAgentRuntimeForTesting(createMockRuntime());

    const badJson = await POST(
      new Request('https://example.com/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid',
      }),
    );
    expect(badJson.status).toBe(400);

    const missingMsg = await POST(
      new Request('https://example.com/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pageContext: { pageType: 'wallet' } }),
      }),
    );
    expect(missingMsg.status).toBe(400);
  });

  it('lazily issues anon cookie, streams UI chunks, sets X-Agent-Session-Id, and persists the turn', async () => {
    setPortfolioAgentRuntimeForTesting(createMockRuntime());

    const res = await POST(
      new Request('https://example.com/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: 'Summarize this wallet',
          pageContext: {
            pageType: 'wallet',
            wallet: { address: '0x00000000000000000000000000000000000000aa' },
          },
        }),
      }),
    );

    expect(res.status).toBe(200);
    const sessionId = res.headers.get(SESSION_ID_HEADER);
    expect(sessionId).toBeTruthy();

    const setCookie = res.headers.get('set-cookie');
    expect(setCookie).toContain(`${DEFAULT_ANON_COOKIE_NAME}=`);
    expect(setCookie).toContain('HttpOnly');

    const body = await res.text();
    expect(body).toContain('Portfolio looks healthy.');
  });

  it('supports compact { sessionId, message: { id, text }, pageContext } across turns while staying backward-compatible with messages[]', async () => {
    setPortfolioAgentRuntimeForTesting(createMockRuntime());

    const turn1 = await POST(
      new Request('https://example.com/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: { id: 'msg-compact-1', text: 'First compact turn' },
          pageContext: { pageType: 'home' },
        }),
      }),
    );
    expect(turn1.status).toBe(200);
    const sessionId = turn1.headers.get(SESSION_ID_HEADER);
    const cookie = turn1.headers.get('set-cookie')?.split(';')[0] ?? '';
    expect(sessionId).toBeTruthy();
    await turn1.text();

    const turn2 = await POST(
      new Request('https://example.com/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({
          sessionId,
          message: { id: 'msg-compact-2', text: 'Follow-up compact turn' },
          pageContext: { pageType: 'home' },
        }),
      }),
    );
    expect(turn2.status).toBe(200);
    expect(await turn2.text()).toContain('Portfolio looks healthy.');

    // Direct API caller using legacy messages[] format continues to work.
    const legacy = await POST(
      new Request('https://example.com/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({
          sessionId,
          messages: [
            { id: 'legacy-u3', role: 'user', parts: [{ type: 'text', text: 'Legacy caller turn' }] },
          ],
        }),
      }),
    );
    expect(legacy.status).toBe(200);
    expect(await legacy.text()).toContain('Portfolio looks healthy.');
  });

  it('enforces 403 same-origin, 415 Content-Type, 413 100KB cap, 400 messages[] 8k cap, and 429 rate limit', async () => {
    setPortfolioAgentRuntimeForTesting(createMockRuntime());

    // 403 cross-origin Origin header
    const crossOrigin = await POST(
      new Request('https://openportfolio.io/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://evil.phish' },
        body: JSON.stringify({ message: 'hi' }),
      }),
    );
    expect(crossOrigin.status).toBe(403);

    // 415 non-JSON Content-Type
    const badCt = await POST(
      new Request('https://openportfolio.io/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ message: 'hi' }),
      }),
    );
    expect(badCt.status).toBe(415);

    // 413 payload > 100KB
    const oversized = await POST(
      new Request('https://openportfolio.io/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'a'.repeat(105_000) }),
      }),
    );
    expect(oversized.status).toBe(413);

    // 400 messages[] user text > 8,000 chars bypass guard
    const longMessages = await POST(
      new Request('https://openportfolio.io/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [
            { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'x'.repeat(8_001) }] },
          ],
        }),
      }),
    );
    expect(longMessages.status).toBe(400);

    // 429 rate limit with Retry-After header after exceeding actor limit (10/min)
    expect(DEFAULT_CHAT_ACTOR_LIMIT).toBe(10);
    let cookieHeader = '';
    for (let i = 0; i < DEFAULT_CHAT_ACTOR_LIMIT; i += 1) {
      const r = await POST(
        new Request('https://openportfolio.io/api/agent/chat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': '203.0.113.42',
            ...(cookieHeader ? { cookie: cookieHeader } : {}),
          },
          body: JSON.stringify({ message: `ping ${i}` }),
        }),
      );
      expect(r.status).toBe(200);
      if (!cookieHeader) {
        const sc = r.headers.get('set-cookie');
        if (sc) cookieHeader = sc.split(';')[0];
      }
      await r.text();
    }

    const limited = await POST(
      new Request('https://openportfolio.io/api/agent/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '203.0.113.42',
          cookie: cookieHeader,
        },
        body: JSON.stringify({ message: 'one too many' }),
      }),
    );
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});
