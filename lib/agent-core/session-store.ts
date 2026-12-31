import { randomUUID } from 'node:crypto';
import type { Actor, AgentSession, StoredMessage } from './types';

export interface CreateSessionInput {
  actor: Actor;
  scopeKey?: string;
  title?: string;
  metadata?: Record<string, unknown>;
}

export interface ListSessionsFilter {
  scopeKey?: string;
  limit?: number;
  cursor?: string;
}

export interface SessionStore {
  createSession(input: CreateSessionInput): Promise<AgentSession>;
  listSessions(actor: Actor, filter?: ListSessionsFilter): Promise<AgentSession[]>;
  getSessionWithMessages(
    sessionId: string,
    actor: Actor,
  ): Promise<{ session: AgentSession; messages: StoredMessage[] } | null>;
  appendTurn(sessionId: string, actor: Actor, messages: StoredMessage[]): Promise<void>;
  updateTitle(sessionId: string, actor: Actor, title: string): Promise<void>;
  deleteSession(sessionId: string, actor: Actor): Promise<void>;
  mergeAnonymousOwner(anonId: string, userId: string): Promise<{ mergedCount: number }>;
}

export class SessionAccessError extends Error {
  readonly code: 'FORBIDDEN' | 'NOT_FOUND';

  constructor(message: string, code: 'FORBIDDEN' | 'NOT_FOUND' = 'FORBIDDEN') {
    super(message);
    this.name = 'SessionAccessError';
    this.code = code;
  }
}

export function isSessionOwner(session: AgentSession, actor: Actor): boolean {
  if (actor.kind === 'authenticated') {
    return session.ownerUserId === actor.userId;
  }
  // Once an anonymous session has been claimed by a user, anonymous actors lose access.
  return session.ownerUserId === null && session.ownerAnonId === actor.anonId;
}

interface SessionRecord {
  session: AgentSession;
  messages: StoredMessage[];
}

export class InMemorySessionStore implements SessionStore {
  private readonly records = new Map<string, SessionRecord>();
  private readonly now: () => Date;
  private readonly generateId: () => string;

  constructor(options?: { now?: () => Date; generateId?: () => string }) {
    this.now = options?.now ?? (() => new Date());
    this.generateId = options?.generateId ?? randomUUID;
  }

  async createSession(input: CreateSessionInput): Promise<AgentSession> {
    const timestamp = this.now().toISOString();
    const session: AgentSession = {
      id: this.generateId(),
      ownerUserId: input.actor.kind === 'authenticated' ? input.actor.userId : null,
      ownerAnonId:
        input.actor.kind === 'anonymous' ? input.actor.anonId : (input.actor.anonId ?? null),
      ...(input.scopeKey !== undefined ? { scopeKey: input.scopeKey } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.metadata !== undefined ? { metadata: structuredClone(input.metadata) } : {}),
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    this.records.set(session.id, { session, messages: [] });
    return structuredClone(session);
  }

  async listSessions(actor: Actor, filter?: ListSessionsFilter): Promise<AgentSession[]> {
    const owned = Array.from(this.records.values())
      .filter((entry) => {
        const { session, messages } = entry;
        if (!isSessionOwner(session, actor)) return false;
        // Ignore blank 0-message orphan sessions left by aborted/failed first turns so they never pollute History.
        if (!session.title && messages.length === 0) return false;
        if (filter?.scopeKey !== undefined && session.scopeKey !== filter.scopeKey) return false;
        return true;
      })
      .map((entry) => entry.session)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    let startIndex = 0;
    if (filter?.cursor) {
      const idx = owned.findIndex((s) => s.id === filter.cursor);
      startIndex = idx >= 0 ? idx + 1 : owned.length;
    }

    const sliced =
      filter?.limit !== undefined
        ? owned.slice(startIndex, startIndex + Math.max(0, filter.limit))
        : owned.slice(startIndex);

    return sliced.map((s) => structuredClone(s));
  }

  async getSessionWithMessages(
    sessionId: string,
    actor: Actor,
  ): Promise<{ session: AgentSession; messages: StoredMessage[] } | null> {
    const record = this.records.get(sessionId);
    if (!record || !isSessionOwner(record.session, actor)) {
      return null;
    }
    return {
      session: structuredClone(record.session),
      messages: structuredClone(record.messages),
    };
  }

  async appendTurn(sessionId: string, actor: Actor, messages: StoredMessage[]): Promise<void> {
    const record = this.requireOwnedRecord(sessionId, actor);
    if (messages.length === 0) return;
    record.messages.push(...structuredClone(messages));
    record.session.updatedAt = this.now().toISOString();
  }

  async updateTitle(sessionId: string, actor: Actor, title: string): Promise<void> {
    const record = this.requireOwnedRecord(sessionId, actor);
    record.session.title = title;
    record.session.updatedAt = this.now().toISOString();
  }

  async deleteSession(sessionId: string, actor: Actor): Promise<void> {
    this.requireOwnedRecord(sessionId, actor);
    this.records.delete(sessionId);
  }

  async mergeAnonymousOwner(anonId: string, userId: string): Promise<{ mergedCount: number }> {
    if (!anonId || !userId) return { mergedCount: 0 };

    let mergedCount = 0;
    const timestamp = this.now().toISOString();
    for (const record of this.records.values()) {
      if (record.session.ownerAnonId === anonId && record.session.ownerUserId === null) {
        record.session.ownerUserId = userId;
        record.session.updatedAt = timestamp;
        mergedCount += 1;
      }
    }
    return { mergedCount };
  }

  private requireOwnedRecord(sessionId: string, actor: Actor): SessionRecord {
    const record = this.records.get(sessionId);
    if (!record) {
      throw new SessionAccessError(`Session "${sessionId}" not found.`, 'NOT_FOUND');
    }
    if (!isSessionOwner(record.session, actor)) {
      throw new SessionAccessError(`Actor does not own session "${sessionId}".`, 'FORBIDDEN');
    }
    return record;
  }
}
