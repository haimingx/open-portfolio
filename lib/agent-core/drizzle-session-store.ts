import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, isNotNull, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn, PgDatabase, PgTable } from 'drizzle-orm/pg-core';
import {
  SessionAccessError,
  type CreateSessionInput,
  type ListSessionsFilter,
  type SessionStore,
} from './session-store';
import type {
  Actor,
  AgentSession,
  StoredMessage,
  StoredMessagePart,
  TokenUsageSummary,
} from './types';

export interface DrizzleAgentSessionsTable extends PgTable {
  id: AnyPgColumn;
  ownerUserId: AnyPgColumn;
  ownerAnonId: AnyPgColumn;
  scopeKey: AnyPgColumn;
  title: AnyPgColumn;
  metadataJson: AnyPgColumn;
  createdAt: AnyPgColumn;
  updatedAt: AnyPgColumn;
}

export interface DrizzleAgentMessagesTable extends PgTable {
  id: AnyPgColumn;
  sessionId: AnyPgColumn;
  role: AnyPgColumn;
  partsJson: AnyPgColumn;
  usageJson: AnyPgColumn;
  createdAt: AnyPgColumn;
}

// Structural type matching node-postgres (pg), NeonHttpDatabase, and other Drizzle PostgreSQL drivers.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type DrizzlePgDb = Pick<PgDatabase<any, any, any>, 'select' | 'insert' | 'update' | 'delete'> & {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  transaction?: <T>(callback: (tx: Pick<PgDatabase<any, any, any>, 'select' | 'insert' | 'update' | 'delete'>) => Promise<T>) => Promise<T>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  batch?: (queries: readonly [any, ...any[]]) => Promise<any>;
};

export interface DrizzleSessionStoreOptions {
  db: DrizzlePgDb;
  tables: {
    sessions: DrizzleAgentSessionsTable;
    messages: DrizzleAgentMessagesTable;
  };
  now?: () => Date;
  generateId?: () => string;
}

interface SessionRow {
  id: string;
  ownerUserId: string | null;
  ownerAnonId: string | null;
  scopeKey: string | null;
  title: string | null;
  metadataJson: Record<string, unknown> | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

interface MessageRow {
  id: string;
  sessionId: string;
  role: string;
  partsJson: StoredMessagePart[];
  usageJson: TokenUsageSummary | null;
  createdAt: Date | string;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function mapSessionRow(row: SessionRow): AgentSession {
  return {
    id: row.id,
    ownerUserId: row.ownerUserId,
    ownerAnonId: row.ownerAnonId,
    ...(row.scopeKey != null ? { scopeKey: row.scopeKey } : {}),
    ...(row.title != null ? { title: row.title } : {}),
    ...(row.metadataJson != null ? { metadata: row.metadataJson } : {}),
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
  };
}

function mapMessageRow(row: MessageRow): StoredMessage {
  const role: StoredMessage['role'] =
    row.role === 'user' || row.role === 'assistant' || row.role === 'system'
      ? row.role
      : 'assistant';
  return {
    id: row.id,
    role,
    parts: row.partsJson,
    ...(row.usageJson != null ? { usage: row.usageJson } : {}),
    createdAt: toIsoString(row.createdAt),
  };
}

export class DrizzleSessionStore implements SessionStore {
  private readonly db: DrizzlePgDb;
  private readonly sessions: DrizzleAgentSessionsTable;
  private readonly messages: DrizzleAgentMessagesTable;
  private readonly now: () => Date;
  private readonly generateId: () => string;

  constructor(options: DrizzleSessionStoreOptions) {
    this.db = options.db;
    this.sessions = options.tables.sessions;
    this.messages = options.tables.messages;
    this.now = options.now ?? (() => new Date());
    this.generateId = options.generateId ?? randomUUID;
  }

  private ownerCondition(actor: Actor): SQL {
    if (actor.kind === 'authenticated') {
      return eq(this.sessions.ownerUserId, actor.userId);
    }
    // Anonymous actors can only access unclaimed sessions matching their anonId.
    return and(
      eq(this.sessions.ownerAnonId, actor.anonId),
      isNull(this.sessions.ownerUserId),
    )!;
  }

  private async assertSessionAccess(sessionId: string, actor: Actor): Promise<void> {
    const rows = (await this.db
      .select({
        id: this.sessions.id,
        ownerUserId: this.sessions.ownerUserId,
        ownerAnonId: this.sessions.ownerAnonId,
      })
      .from(this.sessions)
      .where(eq(this.sessions.id, sessionId))
      .limit(1)) as Array<{
      id: string;
      ownerUserId: string | null;
      ownerAnonId: string | null;
    }>;

    const existing = rows[0];
    if (!existing) {
      throw new SessionAccessError(`Session "${sessionId}" not found.`, 'NOT_FOUND');
    }

    const owns =
      actor.kind === 'authenticated'
        ? existing.ownerUserId === actor.userId
        : existing.ownerUserId === null && existing.ownerAnonId === actor.anonId;

    if (!owns) {
      throw new SessionAccessError(`Actor does not own session "${sessionId}".`, 'FORBIDDEN');
    }
  }

  async createSession(input: CreateSessionInput): Promise<AgentSession> {
    const timestamp = this.now();
    const id = this.generateId();
    const ownerUserId = input.actor.kind === 'authenticated' ? input.actor.userId : null;
    const ownerAnonId =
      input.actor.kind === 'anonymous' ? input.actor.anonId : (input.actor.anonId ?? null);

    const rows = (await this.db
      .insert(this.sessions)
      .values({
        id,
        ownerUserId,
        ownerAnonId,
        scopeKey: input.scopeKey ?? null,
        title: input.title ?? null,
        metadataJson: input.metadata ?? null,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .returning()) as unknown as SessionRow[];

    const created = rows[0];
    if (created) {
      return mapSessionRow(created);
    }

    return {
      id,
      ownerUserId,
      ownerAnonId,
      ...(input.scopeKey !== undefined ? { scopeKey: input.scopeKey } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
      createdAt: timestamp.toISOString(),
      updatedAt: timestamp.toISOString(),
    };
  }

  async listSessions(actor: Actor, filter?: ListSessionsFilter): Promise<AgentSession[]> {
    const conditions: SQL[] = [this.ownerCondition(actor)];
    // Ignore blank 0-message orphan sessions left by aborted/failed first turns so they never pollute History.
    const hasMessages = sql`exists (select 1 from ${this.messages} where ${eq(this.messages.sessionId, this.sessions.id)})`;
    const nonOrphan = or(isNotNull(this.sessions.title), hasMessages);
    if (nonOrphan) {
      conditions.push(nonOrphan);
    }
    if (filter?.scopeKey !== undefined) {
      conditions.push(eq(this.sessions.scopeKey, filter.scopeKey));
    }

    if (filter?.cursor) {
      const cursorRows = (await this.db
        .select({
          id: this.sessions.id,
          updatedAt: this.sessions.updatedAt,
        })
        .from(this.sessions)
        .where(and(eq(this.sessions.id, filter.cursor), this.ownerCondition(actor)))
        .limit(1)) as Array<{ id: string; updatedAt: Date | string }>;

      const cursorRow = cursorRows[0];
      if (!cursorRow) {
        return [];
      }
      const cursorDate = toDate(cursorRow.updatedAt);
      const keyset = or(
        lt(this.sessions.updatedAt, cursorDate),
        and(eq(this.sessions.updatedAt, cursorDate), lt(this.sessions.id, cursorRow.id)),
      );
      if (keyset) conditions.push(keyset);
    }

    const baseQuery = this.db
      .select()
      .from(this.sessions)
      .where(and(...conditions))
      .orderBy(desc(this.sessions.updatedAt), desc(this.sessions.id));

    const rows = (
      filter?.limit !== undefined
        ? await baseQuery.limit(Math.max(0, filter.limit))
        : await baseQuery
    ) as unknown as SessionRow[];

    return rows.map(mapSessionRow);
  }

  async getSessionWithMessages(
    sessionId: string,
    actor: Actor,
  ): Promise<{ session: AgentSession; messages: StoredMessage[] } | null> {
    const sessionRows = (await this.db
      .select()
      .from(this.sessions)
      .where(and(eq(this.sessions.id, sessionId), this.ownerCondition(actor)))
      .limit(1)) as unknown as SessionRow[];

    const sessionRow = sessionRows[0];
    if (!sessionRow) {
      return null;
    }

    const messageRows = (await this.db
      .select()
      .from(this.messages)
      .where(eq(this.messages.sessionId, sessionId))
      .orderBy(asc(this.messages.createdAt), asc(this.messages.id))) as unknown as MessageRow[];

    return {
      session: mapSessionRow(sessionRow),
      messages: messageRows.map(mapMessageRow),
    };
  }

  async appendTurn(sessionId: string, actor: Actor, messages: StoredMessage[]): Promise<void> {
    await this.assertSessionAccess(sessionId, actor);
    if (messages.length === 0) return;

    const updatedAt = this.now();
    const messageValues = messages.map((msg) => ({
      id: msg.id,
      sessionId,
      role: msg.role,
      partsJson: msg.parts,
      usageJson: msg.usage ?? null,
      createdAt: toDate(msg.createdAt),
    }));

    // Prefer standard SQL transaction (node-postgres / Prisma Postgres), then atomic HTTP batch (Neon), then sequential fallback.
    if (typeof this.db.transaction === 'function') {
      await this.db.transaction(async (tx) => {
        await tx.insert(this.messages).values(messageValues);
        await tx
          .update(this.sessions)
          .set({ updatedAt })
          .where(and(eq(this.sessions.id, sessionId), this.ownerCondition(actor)));
      });
      return;
    }

    const insertMessages = this.db.insert(this.messages).values(messageValues);
    const touchSession = this.db
      .update(this.sessions)
      .set({ updatedAt })
      .where(and(eq(this.sessions.id, sessionId), this.ownerCondition(actor)));

    if (typeof this.db.batch === 'function') {
      await this.db.batch([insertMessages, touchSession]);
      return;
    }

    await insertMessages;
    await touchSession;
  }

  async updateTitle(sessionId: string, actor: Actor, title: string): Promise<void> {
    const updated = (await this.db
      .update(this.sessions)
      .set({ title, updatedAt: this.now() })
      .where(and(eq(this.sessions.id, sessionId), this.ownerCondition(actor)))
      .returning({ id: this.sessions.id })) as Array<{ id: string }>;

    if (updated.length === 0) {
      await this.assertSessionAccess(sessionId, actor);
    }
  }

  async deleteSession(sessionId: string, actor: Actor): Promise<void> {
    const deleted = (await this.db
      .delete(this.sessions)
      .where(and(eq(this.sessions.id, sessionId), this.ownerCondition(actor)))
      .returning({ id: this.sessions.id })) as Array<{ id: string }>;

    if (deleted.length === 0) {
      await this.assertSessionAccess(sessionId, actor);
    }
  }

  async mergeAnonymousOwner(anonId: string, userId: string): Promise<{ mergedCount: number }> {
    if (!anonId || !userId) return { mergedCount: 0 };

    // Single atomic idempotent UPDATE preserves owner_anon_id for auditability and zero message copying.
    const claimed = (await this.db
      .update(this.sessions)
      .set({ ownerUserId: userId, updatedAt: this.now() })
      .where(and(eq(this.sessions.ownerAnonId, anonId), isNull(this.sessions.ownerUserId)))
      .returning({ id: this.sessions.id })) as Array<{ id: string }>;

    return { mergedCount: claimed.length };
  }

  async pruneExpiredAnonymousSessions(olderThanDays: number): Promise<{ deletedCount: number }> {
    if (!Number.isFinite(olderThanDays) || olderThanDays < 0) {
      throw new Error('olderThanDays must be a non-negative finite number.');
    }
    const cutoff = new Date(this.now().getTime() - olderThanDays * 24 * 60 * 60 * 1000);
    const deleted = (await this.db
      .delete(this.sessions)
      .where(
        and(
          isNull(this.sessions.ownerUserId),
          isNotNull(this.sessions.ownerAnonId),
          lt(this.sessions.updatedAt, cutoff),
        ),
      )
      .returning({ id: this.sessions.id })) as Array<{ id: string }>;

    return { deletedCount: deleted.length };
  }
}

export function createDrizzleSessionStore(
  options: DrizzleSessionStoreOptions,
): DrizzleSessionStore {
  return new DrizzleSessionStore(options);
}
