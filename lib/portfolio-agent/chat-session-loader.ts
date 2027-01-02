import 'server-only';

import { SessionAccessError, type AgentSession, type StoredMessage } from '@/lib/agent-core';
import { getSessionStore, resolveServerActor, type ResolveActorOptions } from '@/lib/agent-identity';

export interface OwnedChatSession {
  session: AgentSession;
  messages: StoredMessage[];
}

/**
 * Loads a persisted chat session strictly for its verified owner (anonymous cookie or Better Auth)
 * without issuing unsolicited cookies. Returns null for missing, cookieless, or unowned sessions.
 */
export async function loadOwnedChatSession(
  sessionId: string,
  incomingHeaders: Headers,
  options: Omit<ResolveActorOptions, 'issueAnonIfMissing'> = {},
): Promise<OwnedChatSession | null> {
  const trimmed = sessionId?.trim();
  if (!trimmed) return null;

  const resolved = await resolveServerActor(incomingHeaders, options);
  if (!resolved.actor) return null;

  const store = options.sessionStore ?? getSessionStore(options.env);
  try {
    return await store.getSessionWithMessages(trimmed, resolved.actor);
  } catch (error) {
    if (error instanceof SessionAccessError) return null;
    throw error;
  }
}
