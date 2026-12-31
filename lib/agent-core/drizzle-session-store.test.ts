import type { SQL } from 'drizzle-orm';
import { PgDialect, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import {
  DrizzleSessionStore,
  createDrizzleSessionStore,
  type DrizzlePgDb,
} from './drizzle-session-store';
import { SessionAccessError } from './session-store';
import type { Actor, StoredMessage, StoredMessagePart, TokenUsageSummary } from './types';

// Local schema mirrors Postgres columns without importing any host repository module.
const testSessions = pgTable('agent_sessions', {
  id: text('id').primaryKey(),
  ownerUserId: text('owner_user_id'),
  ownerAnonId: text('owner_anon_id'),
  scopeKey: text('scope_key'),
  title: text('title'),
  metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

const testMessages = pgTable('agent_messages', {
  id: text('id').primaryKey(),
  sessionId: text('session_id').notNull(),
  role: text('role').notNull(),
  partsJson: jsonb('parts_json').$type<StoredMessagePart[]>().notNull(),
  usageJson: jsonb('usage_json').$type<TokenUsageSummary>(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

interface SessionRecord {
  id: string;
  ownerUserId: string | null;
  ownerAnonId: string | null;
  scopeKey: string | null;
  title: string | null;
  metadataJson: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MessageRecord {
  id: string;
  sessionId: string;
  role: string;
  partsJson: StoredMessagePart[];
  usageJson: TokenUsageSummary | null;
  createdAt: Date;
}

const dialect = new PgDialect();

function toQuery(condition: SQL | undefined): { sql: string; params: unknown[] } {
  if (!condition) return { sql: '', params: [] };
  return dialect.sqlToQuery(condition);
}

// Evaluates the compiled PostgreSQL WHERE clause produced by DrizzleSessionStore against in-memory rows.
function evaluateWhere<T extends object>(
  rows: T[],
  condition: SQL | undefined,
  colMap: Record<string, keyof T>,
  allMessages: readonly MessageRecord[] = [],
): T[] {
  if (!condition) return [...rows];
  const { sql: rawSql, params } = toQuery(condition);

  const evalExpr = (expr: string, row: T): boolean => {
    const trimmed = expr.trim();
    if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
      // Check if outer parens wrap the whole expression
      let depth = 0;
      let wrapsWhole = true;
      for (let i = 0; i < trimmed.length; i += 1) {
        if (trimmed[i] === '(') depth += 1;
        else if (trimmed[i] === ')') depth -= 1;
        if (depth === 0 && i < trimmed.length - 1) {
          wrapsWhole = false;
          break;
        }
      }
      if (wrapsWhole) return evalExpr(trimmed.slice(1, -1), row);
    }

    // Split top-level OR first (lower precedence), then top-level AND
    for (const op of [' or ', ' and '] as const) {
      const parts: string[] = [];
      let depth = 0;
      let start = 0;
      for (let i = 0; i < trimmed.length; i += 1) {
        if (trimmed[i] === '(') depth += 1;
        else if (trimmed[i] === ')') depth -= 1;
        if (depth === 0 && trimmed.slice(i, i + op.length).toLowerCase() === op) {
          parts.push(trimmed.slice(start, i));
          start = i + op.length;
          i += op.length - 1;
        }
      }
      if (parts.length > 0) {
        parts.push(trimmed.slice(start));
        return op === ' or '
          ? parts.some((p) => evalExpr(p, row))
          : parts.every((p) => evalExpr(p, row));
      }
    }

    if (/^exists\s*\(\s*select\s+.+\s+from\s+"agent_messages"\s+where\s+"agent_messages"\."session_id"\s*=\s*"agent_sessions"\."id"\s*\)$/i.test(trimmed)) {
      const sessionId = (row as unknown as { id?: string }).id;
      return allMessages.some((m) => m.sessionId === sessionId);
    }

    const isNullMatch = /^"[^"]+"\."([^"]+)"\s+is\s+null$/i.exec(trimmed);
    if (isNullMatch) {
      const field = colMap[isNullMatch[1]];
      return row[field] == null;
    }

    const isNotNullMatch = /^"[^"]+"\."([^"]+)"\s+is\s+not\s+null$/i.exec(trimmed);
    if (isNotNullMatch) {
      const field = colMap[isNotNullMatch[1]];
      return row[field] != null;
    }

    const cmpMatch = /^"[^"]+"\."([^"]+)"\s*(=|<)\s*\$(\d+)$/.exec(trimmed);
    if (cmpMatch) {
      const field = colMap[cmpMatch[1]];
      const op = cmpMatch[2];
      const param = params[Number(cmpMatch[3]) - 1];
      const value = row[field];
      const lhs = value instanceof Date ? value.getTime() : value;
      const rhs =
        value instanceof Date
          ? param instanceof Date
            ? param.getTime()
            : typeof param === 'string'
              ? new Date(param).getTime()
              : param
          : param;
      if (op === '=') return lhs === rhs;
      if (op === '<') {
        if (typeof lhs === 'number' && typeof rhs === 'number') return lhs < rhs;
        if (typeof lhs === 'string' && typeof rhs === 'string') return lhs < rhs;
      }
    }

    throw new Error(`Unsupported WHERE predicate in mock DB: ${trimmed}`);
  };

  return rows.filter((row) => evalExpr(rawSql, row));
}

const SESSION_COL_MAP: Record<string, keyof SessionRecord> = {
  id: 'id',
  owner_user_id: 'ownerUserId',
  owner_anon_id: 'ownerAnonId',
  scope_key: 'scopeKey',
  title: 'title',
  metadata_json: 'metadataJson',
  created_at: 'createdAt',
  updated_at: 'updatedAt',
};

const MESSAGE_COL_MAP: Record<string, keyof MessageRecord> = {
  id: 'id',
  session_id: 'sessionId',
  role: 'role',
  parts_json: 'partsJson',
  usage_json: 'usageJson',
  created_at: 'createdAt',
};

function createFakePgDb(options?: { enableBatch?: boolean; enableTransaction?: boolean }) {
  const sessions: SessionRecord[] = [];
  const messages: MessageRecord[] = [];
  const batchCalls: number[] = [];
  let transactionCalls = 0;
  const sqlLog: Array<{ op: string; sql: string; params: unknown[] }> = [];

  const makeThenable = <T>(exec: () => T) => ({
    then: (
      onFulfilled?: (val: T) => unknown,
      onRejected?: (err: unknown) => unknown,
    ) => Promise.resolve().then(exec).then(onFulfilled, onRejected),
    _exec: exec,
  });

  const db = {
    select: () => ({
      from: (table: unknown) => {
        let condition: SQL | undefined;
        let maxRows: number | undefined;
        let ordered = false;

        const run = () => {
          const isMsg = table === testMessages;
          const q = toQuery(condition);
          sqlLog.push({ op: isMsg ? 'select:messages' : 'select:sessions', ...q });
          if (isMsg) {
            const matched = evaluateWhere(messages, condition, MESSAGE_COL_MAP);
            matched.sort(
              (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
            );
            return (maxRows !== undefined ? matched.slice(0, maxRows) : matched).map((r) => ({
              ...r,
            }));
          }
          const matched = evaluateWhere(sessions, condition, SESSION_COL_MAP, messages);
          if (ordered) {
            matched.sort(
              (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || b.id.localeCompare(a.id),
            );
          }
          return (maxRows !== undefined ? matched.slice(0, maxRows) : matched).map((r) => ({
            ...r,
          }));
        };

        const chain = {
          where: (cond: SQL | undefined) => {
            condition = cond;
            return chain;
          },
          orderBy: () => {
            ordered = true;
            return chain;
          },
          limit: (n: number) => {
            maxRows = n;
            return chain;
          },
          ...makeThenable(run),
        };
        return chain;
      },
    }),

    insert: (table: unknown) => ({
      values: (input: Record<string, unknown> | Array<Record<string, unknown>>) => {
        const items = Array.isArray(input) ? input : [input];
        const run = () => {
          if (table === testSessions) {
            const inserted = items.map((item) => {
              const row: SessionRecord = {
                id: item.id as string,
                ownerUserId: (item.ownerUserId as string | null) ?? null,
                ownerAnonId: (item.ownerAnonId as string | null) ?? null,
                scopeKey: (item.scopeKey as string | null) ?? null,
                title: (item.title as string | null) ?? null,
                metadataJson: (item.metadataJson as Record<string, unknown> | null) ?? null,
                createdAt: item.createdAt as Date,
                updatedAt: item.updatedAt as Date,
              };
              sessions.push(row);
              return { ...row };
            });
            return inserted;
          }
          const inserted = items.map((item) => {
            const row: MessageRecord = {
              id: item.id as string,
              sessionId: item.sessionId as string,
              role: item.role as string,
              partsJson: structuredClone(item.partsJson as StoredMessagePart[]),
              usageJson: (item.usageJson as TokenUsageSummary | null) ?? null,
              createdAt: item.createdAt as Date,
            };
            messages.push(row);
            return { ...row };
          });
          return inserted;
        };

        const builder = {
          returning: () => makeThenable(run),
          ...makeThenable(run),
        };
        return builder;
      },
    }),

    update: (table: unknown) => ({
      set: (patch: Partial<SessionRecord>) => ({
        where: (condition: SQL | undefined) => {
          const run = () => {
            if (table !== testSessions) return [];
            const q = toQuery(condition);
            sqlLog.push({ op: 'update:sessions', ...q });
            const matched = evaluateWhere(sessions, condition, SESSION_COL_MAP, messages);
            for (const row of matched) {
              if (patch.ownerUserId !== undefined) row.ownerUserId = patch.ownerUserId;
              if (patch.title !== undefined) row.title = patch.title;
              if (patch.updatedAt !== undefined) row.updatedAt = patch.updatedAt;
            }
            return matched.map((r) => ({ id: r.id }));
          };
          return {
            returning: () => makeThenable(run),
            ...makeThenable(run),
          };
        },
      }),
    }),

    delete: (table: unknown) => ({
      where: (condition: SQL | undefined) => {
        const run = () => {
          if (table !== testSessions) return [];
          const q = toQuery(condition);
          sqlLog.push({ op: 'delete:sessions', ...q });
          const matched = evaluateWhere(sessions, condition, SESSION_COL_MAP, messages);
          const matchedIds = new Set(matched.map((r) => r.id));
          for (let i = sessions.length - 1; i >= 0; i -= 1) {
            if (matchedIds.has(sessions[i].id)) sessions.splice(i, 1);
          }
          // Mirror PostgreSQL ON DELETE CASCADE on agent_messages.session_id.
          for (let i = messages.length - 1; i >= 0; i -= 1) {
            if (matchedIds.has(messages[i].sessionId)) messages.splice(i, 1);
          }
          return matched.map((r) => ({ id: r.id }));
        };
        return {
          returning: () => makeThenable(run),
          ...makeThenable(run),
        };
      },
    }),

    ...(options?.enableTransaction
      ? {
          transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => {
            transactionCalls += 1;
            return cb(db);
          }),
        }
      : {}),

    ...(options?.enableBatch !== false
      ? {
          batch: vi.fn(async (queries: ReadonlyArray<{ _exec: () => unknown }>) => {
            batchCalls.push(queries.length);
            return queries.map((q) => q._exec());
          }),
        }
      : {}),
  };

  return {
    db: db as unknown as DrizzlePgDb,
    sessions,
    messages,
    batchCalls,
    getTransactionCalls: () => transactionCalls,
    sqlLog,
  };
}

function makeMessage(id: string, text: string, createdAt: string, role: 'user' | 'assistant' = 'user'): StoredMessage {
  return {
    id,
    role,
    parts: [{ type: 'text', text }],
    createdAt,
  };
}

describe('DrizzleSessionStore', () => {
  it('creates, lists with scopeKey/limit/cursor, enforces ownership, and appends turns atomically via batch', async () => {
    let tick = 0;
    const fake = createFakePgDb({ enableBatch: true });
    const store = createDrizzleSessionStore({
      db: fake.db,
      tables: { sessions: testSessions, messages: testMessages },
      now: () => new Date(1_700_000_000_000 + ++tick * 1000),
      generateId: () => `sess-${tick}`,
    });

    const anonA: Actor = { kind: 'anonymous', anonId: 'anon-a' };
    const anonB: Actor = { kind: 'anonymous', anonId: 'anon-b' };
    const user1: Actor = { kind: 'authenticated', userId: 'user-1' };

    const s1 = await store.createSession({ actor: anonA, scopeKey: 'wallet:0x1' });
    const s2 = await store.createSession({ actor: anonA, scopeKey: 'wallet:0x2', title: 'Wallet 0x2' });
    const s3 = await store.createSession({ actor: anonA, scopeKey: 'wallet:0x1', title: 'Wallet 0x1 older' });
    const orphan = await store.createSession({ actor: anonA, scopeKey: 'wallet:0x1' });

    // Append turn uses db.batch([insertMessages, updateSession])
    await store.appendTurn(s1.id, anonA, [
      makeMessage('m1', 'hello', '2026-01-01T00:00:01.000Z', 'user'),
      makeMessage('m2', 'hi there', '2026-01-01T00:00:02.000Z', 'assistant'),
    ]);
    expect(fake.batchCalls).toEqual([2]);

    // List with scopeKey + limit + cursor (s1 was touched by appendTurn so it is now newest; blank 0-message orphan is excluded)
    const page1 = await store.listSessions(anonA, { scopeKey: 'wallet:0x1', limit: 1 });
    expect(page1.map((s) => s.id)).toEqual([s1.id]);

    const page2 = await store.listSessions(anonA, {
      scopeKey: 'wallet:0x1',
      limit: 5,
      cursor: s1.id,
    });
    expect(page2.map((s) => s.id)).toEqual([s3.id]);
    expect(page2.map((s) => s.id)).not.toContain(orphan.id);

    // Strict cross-actor isolation
    expect(await store.listSessions(anonB)).toEqual([]);
    expect(await store.listSessions(user1)).toEqual([]);
    expect(await store.getSessionWithMessages(s1.id, anonB)).toBeNull();
    expect(await store.getSessionWithMessages(s1.id, user1)).toBeNull();

    await expect(
      store.appendTurn(s1.id, anonB, [makeMessage('m3', 'hijack', '2026-01-01T00:00:03.000Z')]),
    ).rejects.toMatchObject({ name: 'SessionAccessError', code: 'FORBIDDEN' });

    await expect(store.updateTitle(s1.id, user1, 'hacked')).rejects.toBeInstanceOf(
      SessionAccessError,
    );
    await expect(store.deleteSession(s1.id, anonB)).rejects.toBeInstanceOf(SessionAccessError);
    await expect(store.deleteSession('missing-id', anonA)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    // Owner read, title update, and cascade delete succeed
    await store.updateTitle(s1.id, anonA, 'Wallet 0x1 Chat');
    const loaded = await store.getSessionWithMessages(s1.id, anonA);
    expect(loaded?.session.title).toBe('Wallet 0x1 Chat');
    expect(loaded?.messages.map((m) => m.id)).toEqual(['m1', 'm2']);

    await store.deleteSession(s1.id, anonA);
    expect(await store.getSessionWithMessages(s1.id, anonA)).toBeNull();
    expect(fake.messages).toHaveLength(0);
    expect((await store.listSessions(anonA)).map((s) => s.id).sort()).toEqual(
      [s2.id, s3.id].sort(),
    );
  });

  it('prefers standard SQL db.transaction for appendTurn when supported (node-postgres / Prisma Postgres)', async () => {
    const fake = createFakePgDb({ enableTransaction: true, enableBatch: true });
    const store = new DrizzleSessionStore({
      db: fake.db,
      tables: { sessions: testSessions, messages: testMessages },
    });

    const actor: Actor = { kind: 'authenticated', userId: 'u-tx' };
    const created = await store.createSession({ actor });
    await store.appendTurn(created.id, actor, [
      makeMessage('m-tx-1', 'atomic via transaction', '2026-01-01T00:00:00.000Z'),
    ]);

    expect(fake.getTransactionCalls()).toBe(1);
    expect(fake.batchCalls).toEqual([]);
    const loaded = await store.getSessionWithMessages(created.id, actor);
    expect(loaded?.messages.map((m) => m.id)).toEqual(['m-tx-1']);
  });

  it('falls back cleanly when neither db.transaction nor db.batch is available', async () => {
    const fake = createFakePgDb({ enableBatch: false, enableTransaction: false });
    const store = new DrizzleSessionStore({
      db: fake.db,
      tables: { sessions: testSessions, messages: testMessages },
    });

    const actor: Actor = { kind: 'authenticated', userId: 'u-seq' };
    const created = await store.createSession({ actor });
    await store.appendTurn(created.id, actor, [
      makeMessage('m1', 'sequential', '2026-01-01T00:00:00.000Z'),
    ]);

    const loaded = await store.getSessionWithMessages(created.id, actor);
    expect(loaded?.messages).toHaveLength(1);
  });

  it('merges anonymous sessions idempotently for both brand-new and returning users', async () => {
    let tick = 0;
    const fake = createFakePgDb();
    const store = createDrizzleSessionStore({
      db: fake.db,
      tables: { sessions: testSessions, messages: testMessages },
      now: () => new Date(1_700_000_000_000 + ++tick * 1000),
    });

    // Scenario A: brand-new user claims anonymous sessions
    const anonNew: Actor = { kind: 'anonymous', anonId: 'anon-new' };
    const newUser: Actor = { kind: 'authenticated', userId: 'user-new' };
    const a1 = await store.createSession({ actor: anonNew });
    const a2 = await store.createSession({ actor: anonNew, title: 'Second anon chat' });
    await store.appendTurn(a1.id, anonNew, [makeMessage('m1', 'anon msg', '2026-01-01T00:00:00.000Z')]);

    expect(await store.mergeAnonymousOwner('anon-new', 'user-new')).toEqual({ mergedCount: 2 });
    // Re-running is strictly idempotent
    expect(await store.mergeAnonymousOwner('anon-new', 'user-new')).toEqual({ mergedCount: 0 });

    const newUserSessions = await store.listSessions(newUser);
    expect(newUserSessions.map((s) => s.id).sort()).toEqual([a1.id, a2.id].sort());
    expect(newUserSessions.every((s) => s.ownerAnonId === 'anon-new')).toBe(true);
    expect(await store.getSessionWithMessages(a1.id, anonNew)).toBeNull();
    expect((await store.getSessionWithMessages(a1.id, newUser))?.messages).toHaveLength(1);

    // Scenario B: returning user with existing sessions logs in on a new anonymous device
    const returningUser: Actor = { kind: 'authenticated', userId: 'user-returning' };
    const mobileAnon: Actor = { kind: 'anonymous', anonId: 'anon-mobile' };
    const existingSession = await store.createSession({ actor: returningUser, title: 'Desktop' });
    const mobileSession = await store.createSession({ actor: mobileAnon, title: 'Mobile' });

    expect(await store.mergeAnonymousOwner('anon-mobile', 'user-returning')).toEqual({
      mergedCount: 1,
    });
    expect(await store.mergeAnonymousOwner('anon-mobile', 'user-returning')).toEqual({
      mergedCount: 0,
    });

    const combined = await store.listSessions(returningUser);
    expect(combined.map((s) => s.id).sort()).toEqual([existingSession.id, mobileSession.id].sort());

    // Confirm generated SQL enforces WHERE owner_anon_id = $1 AND owner_user_id IS NULL
    const mergeSql = fake.sqlLog.find(
      (entry) =>
        entry.op === 'update:sessions' &&
        entry.sql.includes('"owner_anon_id"') &&
        entry.sql.toLowerCase().includes('is null'),
    );
    expect(mergeSql).toBeDefined();
  });

  it('prunes only expired unclaimed anonymous sessions', async () => {
    let currentTime = new Date('2026-01-01T00:00:00.000Z');
    const fake = createFakePgDb();
    const store = createDrizzleSessionStore({
      db: fake.db,
      tables: { sessions: testSessions, messages: testMessages },
      now: () => currentTime,
    });

    const oldAnon: Actor = { kind: 'anonymous', anonId: 'anon-old' };
    const recentAnon: Actor = { kind: 'anonymous', anonId: 'anon-recent' };
    const authedUser: Actor = { kind: 'authenticated', userId: 'user-keep' };

    const expiredAnonSession = await store.createSession({ actor: oldAnon });
    const oldAuthedSession = await store.createSession({ actor: authedUser });

    // Advance 40 days and create a fresh anonymous session
    currentTime = new Date('2026-02-10T00:00:00.000Z');
    const freshAnonSession = await store.createSession({ actor: recentAnon });

    const pruned = await store.pruneExpiredAnonymousSessions(30);
    expect(pruned).toEqual({ deletedCount: 1 });

    expect(await store.getSessionWithMessages(expiredAnonSession.id, oldAnon)).toBeNull();
    expect(await store.getSessionWithMessages(oldAuthedSession.id, authedUser)).not.toBeNull();
    expect(await store.getSessionWithMessages(freshAnonSession.id, recentAnon)).not.toBeNull();
  });
});
