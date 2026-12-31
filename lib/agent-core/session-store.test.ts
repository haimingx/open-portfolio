import { describe, expect, it } from 'vitest';
import { InMemorySessionStore, SessionAccessError } from './session-store';
import type { Actor, StoredMessage } from './types';

function makeMessage(id: string, text: string, role: 'user' | 'assistant' = 'user'): StoredMessage {
  return {
    id,
    role,
    parts: [{ type: 'text', text }],
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('InMemorySessionStore', () => {
  it('enforces strict actor ownership isolation across read, append, update, and delete', async () => {
    let tick = 0;
    const store = new InMemorySessionStore({
      now: () => new Date(1_700_000_000_000 + ++tick * 1000),
    });

    const anonA: Actor = { kind: 'anonymous', anonId: 'anon-a' };
    const anonB: Actor = { kind: 'anonymous', anonId: 'anon-b' };
    const user1: Actor = { kind: 'authenticated', userId: 'user-1' };

    const session = await store.createSession({ actor: anonA, scopeKey: 'scope:1' });
    await store.appendTurn(session.id, anonA, [makeMessage('m1', 'hello')]);

    // Owner succeeds
    const loaded = await store.getSessionWithMessages(session.id, anonA);
    expect(loaded?.messages).toHaveLength(1);
    expect(await store.listSessions(anonA)).toHaveLength(1);

    // Other anonymous actor and authenticated user are denied
    expect(await store.getSessionWithMessages(session.id, anonB)).toBeNull();
    expect(await store.getSessionWithMessages(session.id, user1)).toBeNull();
    expect(await store.listSessions(anonB)).toEqual([]);
    expect(await store.listSessions(user1)).toEqual([]);

    await expect(
      store.appendTurn(session.id, anonB, [makeMessage('m2', 'hijack')]),
    ).rejects.toBeInstanceOf(SessionAccessError);
    await expect(store.updateTitle(session.id, user1, 'hacked')).rejects.toBeInstanceOf(
      SessionAccessError,
    );
    await expect(store.deleteSession(session.id, anonB)).rejects.toBeInstanceOf(
      SessionAccessError,
    );

    // Owner can update title and delete
    await store.updateTitle(session.id, anonA, 'My Chat');
    expect((await store.getSessionWithMessages(session.id, anonA))?.session.title).toBe('My Chat');

    await store.deleteSession(session.id, anonA);
    expect(await store.getSessionWithMessages(session.id, anonA)).toBeNull();
  });

  it('merges anonymous sessions idempotently for a brand-new authenticated user', async () => {
    let tick = 0;
    const store = new InMemorySessionStore({
      now: () => new Date(1_700_000_000_000 + ++tick * 1000),
    });

    const anon: Actor = { kind: 'anonymous', anonId: 'anon-new' };
    const otherAnon: Actor = { kind: 'anonymous', anonId: 'anon-other' };
    const newUser: Actor = { kind: 'authenticated', userId: 'user-new' };

    const s1 = await store.createSession({ actor: anon, scopeKey: 'wallet:0x1' });
    const s2 = await store.createSession({ actor: anon, scopeKey: 'wallet:0x2', title: 'Wallet 0x2' });
    const sOther = await store.createSession({ actor: otherAnon, scopeKey: 'wallet:0x3', title: 'Other' });
    await store.appendTurn(s1.id, anon, [makeMessage('m1', 'anon question')]);

    // First merge claims both anon sessions and leaves unrelated anon untouched
    expect(await store.mergeAnonymousOwner('anon-new', 'user-new')).toEqual({ mergedCount: 2 });
    // Second merge is strictly idempotent
    expect(await store.mergeAnonymousOwner('anon-new', 'user-new')).toEqual({ mergedCount: 0 });

    const userSessions = await store.listSessions(newUser);
    expect(userSessions.map((s) => s.id).sort()).toEqual([s1.id, s2.id].sort());
    expect(userSessions.every((s) => s.ownerUserId === 'user-new' && s.ownerAnonId === 'anon-new')).toBe(
      true,
    );

    // Messages remain intact after ownership claim
    const loaded = await store.getSessionWithMessages(s1.id, newUser);
    expect(loaded?.messages.map((m) => m.id)).toEqual(['m1']);

    // Old anonymous actor loses access once claimed by userId; other anon keeps theirs
    expect(await store.getSessionWithMessages(s1.id, anon)).toBeNull();
    expect(await store.getSessionWithMessages(sOther.id, otherAnon)).not.toBeNull();
  });

  it('merges new-device anonymous sessions into a returning user without losing prior history', async () => {
    let tick = 0;
    const store = new InMemorySessionStore({
      now: () => new Date(1_700_000_000_000 + ++tick * 1000),
    });

    const returningUser: Actor = { kind: 'authenticated', userId: 'user-veteran' };
    const newDeviceAnon: Actor = { kind: 'anonymous', anonId: 'anon-phone' };

    const oldSession = await store.createSession({ actor: returningUser, title: 'Old Desktop Chat' });
    await store.appendTurn(oldSession.id, returningUser, [makeMessage('old-1', 'previous message')]);

    const phoneSession = await store.createSession({ actor: newDeviceAnon, title: 'Mobile Draft' });
    await store.appendTurn(phoneSession.id, newDeviceAnon, [makeMessage('new-1', 'mobile question')]);

    const mergeResult = await store.mergeAnonymousOwner('anon-phone', 'user-veteran');
    expect(mergeResult).toEqual({ mergedCount: 1 });
    expect(await store.mergeAnonymousOwner('anon-phone', 'user-veteran')).toEqual({
      mergedCount: 0,
    });

    const allSessions = await store.listSessions(returningUser);
    expect(allSessions.map((s) => s.id).sort()).toEqual([oldSession.id, phoneSession.id].sort());
    expect((await store.getSessionWithMessages(oldSession.id, returningUser))?.messages).toHaveLength(1);
    expect((await store.getSessionWithMessages(phoneSession.id, returningUser))?.messages).toHaveLength(1);
  });

  it('filters by scopeKey, supports cursor pagination, and excludes blank 0-message orphan sessions', async () => {
    let tick = 0;
    const store = new InMemorySessionStore({
      now: () => new Date(1_700_000_000_000 + ++tick * 1000),
    });
    const actor: Actor = { kind: 'authenticated', userId: 'u1' };

    const s1 = await store.createSession({ actor, scopeKey: 'a', title: 'First chat' });
    const s2 = await store.createSession({ actor, scopeKey: 'b', title: 'Scope B chat' });
    const s3 = await store.createSession({ actor, scopeKey: 'a' });
    await store.appendTurn(s3.id, actor, [makeMessage('m-s3', 'untitled but has message')]);
    const orphan = await store.createSession({ actor, scopeKey: 'a' });

    const page1 = await store.listSessions(actor, { scopeKey: 'a', limit: 1 });
    expect(page1.map((s) => s.id)).toEqual([s3.id]);

    const page2 = await store.listSessions(actor, { scopeKey: 'a', limit: 5, cursor: s3.id });
    expect(page2.map((s) => s.id)).toEqual([s1.id]);
    expect(page2.map((s) => s.id)).not.toContain(orphan.id);

    const onlyB = await store.listSessions(actor, { scopeKey: 'b' });
    expect(onlyB.map((s) => s.id)).toEqual([s2.id]);
  });
});
