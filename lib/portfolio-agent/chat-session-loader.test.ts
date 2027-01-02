import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  DEFAULT_ANON_COOKIE_NAME,
  InMemorySessionStore,
  createAnonToken,
} from '@/lib/agent-core';
import { loadOwnedChatSession } from './chat-session-loader';

const TEST_ENV = {
  NODE_ENV: 'test',
  AGENT_ANON_SECRET: 'chat-loader-unit-test-secret-32-bytes',
};

function headersWithAnon(anonId: string): Headers {
  const token = createAnonToken(anonId, TEST_ENV.AGENT_ANON_SECRET);
  return new Headers({ cookie: `${DEFAULT_ANON_COOKIE_NAME}=${token}` });
}

describe('loadOwnedChatSession', () => {
  it('loads session and messages for verified owner and returns null for cookieless, non-owner, or missing sessions', async () => {
    const store = new InMemorySessionStore();
    const owner = { kind: 'anonymous' as const, anonId: 'anon-owner-1' };
    const session = await store.createSession({
      actor: owner,
      scopeKey: 'page:chat',
      title: 'Vitalik treasury breakdown',
    });
    const now = new Date().toISOString();
    await store.appendTurn(session.id, owner, [
      {
        id: 'u-1',
        role: 'user',
        parts: [{ type: 'text', text: 'Summarize vitalik.eth' }],
        createdAt: now,
      },
      {
        id: 'a-1',
        role: 'assistant',
        parts: [{ type: 'text', text: 'Here is the summary.' }],
        createdAt: now,
      },
    ]);

    // Owner receives session + persisted messages without issuing cookies
    const owned = await loadOwnedChatSession(session.id, headersWithAnon('anon-owner-1'), {
      sessionStore: store,
      auth: null,
      env: TEST_ENV,
    });
    expect(owned).not.toBeNull();
    expect(owned?.session.id).toBe(session.id);
    expect(owned?.session.title).toBe('Vitalik treasury breakdown');
    expect(owned?.messages).toHaveLength(2);

    // Different anonymous visitor gets null (strict 404 isolation)
    const foreign = await loadOwnedChatSession(session.id, headersWithAnon('anon-stranger-2'), {
      sessionStore: store,
      auth: null,
      env: TEST_ENV,
    });
    expect(foreign).toBeNull();

    // Cookieless visitor gets null
    const cookieless = await loadOwnedChatSession(session.id, new Headers(), {
      sessionStore: store,
      auth: null,
      env: TEST_ENV,
    });
    expect(cookieless).toBeNull();

    // Missing session ID returns null even for authenticated owner
    const missing = await loadOwnedChatSession('does-not-exist', headersWithAnon('anon-owner-1'), {
      sessionStore: store,
      auth: null,
      env: TEST_ENV,
    });
    expect(missing).toBeNull();

    // Blank session ID returns null
    const blank = await loadOwnedChatSession('   ', headersWithAnon('anon-owner-1'), {
      sessionStore: store,
      auth: null,
      env: TEST_ENV,
    });
    expect(blank).toBeNull();
  });
});
