import 'server-only';

import { randomBytes, randomUUID } from 'node:crypto';
import {
  DEFAULT_ANON_COOKIE_NAME,
  InMemorySessionStore,
  createAnonToken,
  createDrizzleSessionStore,
  parseCookieHeader,
  serializeAnonCookie,
  verifyAnonToken,
  type Actor,
  type SessionStore,
} from '@/lib/agent-core';
import { getAuth, type AppAuth } from '@/lib/auth';
import { getDb, resolveDatabaseUrl, schema } from '@/lib/db';

export interface AuthenticatedUserInfo {
  id: string;
  name?: string | null;
  email?: string | null;
  image?: string | null;
}

export interface AuthSessionReader {
  api: {
    getSession(options: { headers: Headers }): Promise<{
      user?: AuthenticatedUserInfo | null;
    } | null>;
  };
}

export interface ResolveActorOptions {
  issueAnonIfMissing?: boolean;
  sessionStore?: SessionStore;
  auth?: AuthSessionReader | AppAuth | null;
  env?: Record<string, string | undefined>;
  nowMs?: number;
}

export interface ResolvedRequestActor {
  actor: Actor | null;
  user: AuthenticatedUserInfo | null;
  setCookieHeaders: string[];
  mergedAnonymousCount: number;
}

const GLOBAL_SESSION_STORE_KEY = Symbol.for('open-portfolio:agent-session-memory-store');
const GLOBAL_ANON_SECRET_KEY = Symbol.for('open-portfolio:agent-ephemeral-anon-secret');

interface IdentityGlobals {
  [GLOBAL_SESSION_STORE_KEY]?: InMemorySessionStore;
  [GLOBAL_ANON_SECRET_KEY]?: string;
}

let cachedDbUrl: string | null = null;
let cachedDrizzleStore: SessionStore | null = null;
let testSessionStoreOverride: SessionStore | null = null;
let warnedMissingProdSecret = false;

function getEphemeralFallbackSecret(): string {
  const g = globalThis as IdentityGlobals;
  if (!g[GLOBAL_ANON_SECRET_KEY]) {
    g[GLOBAL_ANON_SECRET_KEY] = randomBytes(32).toString('hex');
  }
  return g[GLOBAL_ANON_SECRET_KEY];
}

export function resolveAnonSecret(env: Record<string, string | undefined> = process.env): string {
  const configured = env.AGENT_ANON_SECRET?.trim() || env.BETTER_AUTH_SECRET?.trim();
  if (configured) return configured;

  if (env.NODE_ENV === 'production' && !warnedMissingProdSecret) {
    warnedMissingProdSecret = true;
    console.error(
      'open-portfolio: AGENT_ANON_SECRET and BETTER_AUTH_SECRET are unset in production; using ephemeral process secret (anonymous sessions will reset across cold starts).',
    );
  }
  return getEphemeralFallbackSecret();
}

export function getSessionStore(
  env: Record<string, string | undefined> = process.env,
): SessionStore {
  if (testSessionStoreOverride) {
    return testSessionStoreOverride;
  }

  const dbUrl = resolveDatabaseUrl(env);
  const db = getDb(env);
  if (db && dbUrl) {
    if (cachedDrizzleStore && cachedDbUrl === dbUrl) {
      return cachedDrizzleStore;
    }
    cachedDbUrl = dbUrl;
    cachedDrizzleStore = createDrizzleSessionStore({
      db,
      tables: { sessions: schema.agentSessions, messages: schema.agentMessages },
    });
    return cachedDrizzleStore;
  }

  const g = globalThis as IdentityGlobals;
  if (!g[GLOBAL_SESSION_STORE_KEY]) {
    g[GLOBAL_SESSION_STORE_KEY] = new InMemorySessionStore();
  }
  return g[GLOBAL_SESSION_STORE_KEY];
}

export function setSessionStoreForTesting(store: SessionStore | null): void {
  testSessionStoreOverride = store;
  const g = globalThis as IdentityGlobals;
  delete g[GLOBAL_SESSION_STORE_KEY];
  cachedDbUrl = null;
  cachedDrizzleStore = null;
}

export async function resolveRequestActor(
  request: Request,
  options: ResolveActorOptions = {},
): Promise<ResolvedRequestActor> {
  const env = options.env ?? process.env;
  const nowMs = options.nowMs ?? Date.now();
  const secret = resolveAnonSecret(env);
  const store = options.sessionStore ?? getSessionStore(env);
  const auth = options.auth !== undefined ? options.auth : getAuth(env);
  const secureCookie = env.NODE_ENV === 'production';

  const rawAnonCookie = parseCookieHeader(
    request.headers.get('cookie'),
    DEFAULT_ANON_COOKIE_NAME,
  );
  const verifiedAnon = verifyAnonToken(rawAnonCookie, secret, undefined, nowMs);

  // 1. Prefer authenticated Better Auth session when configured.
  if (auth) {
    let authUser: AuthenticatedUserInfo | null = null;
    try {
      const authSession = await auth.api.getSession({ headers: request.headers });
      authUser = authSession?.user ?? null;
    } catch (error) {
      console.error('open-portfolio: reading auth session failed', error);
    }

    if (authUser?.id) {
      const setCookieHeaders: string[] = [];
      let mergedAnonymousCount = 0;

      // Isolate fallback merge errors so a transient DB outage never downgrades an authenticated user to anonymous.
      if (verifiedAnon) {
        try {
          const result = await store.mergeAnonymousOwner(verifiedAnon.anonId, authUser.id);
          mergedAnonymousCount = result.mergedCount;
          setCookieHeaders.push(
            serializeAnonCookie('', {
              maxAge: 0,
              secure: secureCookie,
            }),
          );
        } catch (error) {
          console.error('open-portfolio: fallback anonymous session merge failed', error);
        }
      }

      return {
        actor: {
          kind: 'authenticated',
          userId: authUser.id,
          ...(verifiedAnon ? { anonId: verifiedAnon.anonId } : {}),
        },
        user: {
          id: authUser.id,
          name: authUser.name ?? null,
          email: authUser.email ?? null,
          image: authUser.image ?? null,
        },
        setCookieHeaders,
        mergedAnonymousCount,
      };
    }
  }

  // 2. Reuse verified anonymous cookie when present.
  if (verifiedAnon) {
    return {
      actor: { kind: 'anonymous', anonId: verifiedAnon.anonId },
      user: null,
      setCookieHeaders: [],
      mergedAnonymousCount: 0,
    };
  }

  // 3. Lazy issuance: only mint a new anonymous identity on write requests (e.g., first chat turn).
  if (options.issueAnonIfMissing) {
    const anonId = randomUUID();
    const token = createAnonToken(anonId, secret, nowMs);
    return {
      actor: { kind: 'anonymous', anonId },
      user: null,
      setCookieHeaders: [serializeAnonCookie(token, { secure: secureCookie })],
      mergedAnonymousCount: 0,
    };
  }

  return {
    actor: null,
    user: null,
    setCookieHeaders: [],
    mergedAnonymousCount: 0,
  };
}

export interface ResolveAnonymousPageActorOptions {
  issueAnonIfMissing?: boolean;
  env?: Record<string, string | undefined>;
  nowMs?: number;
}

export interface ResolvedAnonymousPageActor {
  anonId: string | null;
  setCookieHeaders: string[];
}

/**
 * Resolves or lazily issues the signed HttpOnly agent_anon_id cookie for portfolio page routes
 * without requiring Better Auth or hitting any session store.
 */
export function resolveAnonymousPageActor(
  request: Request,
  options: ResolveAnonymousPageActorOptions = {},
): ResolvedAnonymousPageActor {
  const env = options.env ?? process.env;
  const nowMs = options.nowMs ?? Date.now();
  const secret = resolveAnonSecret(env);
  const secureCookie = env.NODE_ENV === 'production';

  const rawAnonCookie = parseCookieHeader(
    request.headers.get('cookie'),
    DEFAULT_ANON_COOKIE_NAME,
  );
  const verifiedAnon = verifyAnonToken(rawAnonCookie, secret, undefined, nowMs);
  if (verifiedAnon) {
    return {
      anonId: verifiedAnon.anonId,
      setCookieHeaders: [],
    };
  }

  if (options.issueAnonIfMissing) {
    const anonId = randomUUID();
    const token = createAnonToken(anonId, secret, nowMs);
    return {
      anonId,
      setCookieHeaders: [serializeAnonCookie(token, { secure: secureCookie })],
    };
  }

  return {
    anonId: null,
    setCookieHeaders: [],
  };
}

/**
 * Verifies an existing signed agent_anon_id cookie value (e.g., from next/headers cookies())
 * without issuing a new cookie or touching any database/session store.
 */
export function resolveAnonymousPageActorFromCookieValue(
  rawCookieValue: string | null | undefined,
  options: { env?: Record<string, string | undefined>; nowMs?: number } = {},
): string | null {
  if (!rawCookieValue) return null;
  const env = options.env ?? process.env;
  const nowMs = options.nowMs ?? Date.now();
  const secret = resolveAnonSecret(env);
  const verified = verifyAnonToken(rawCookieValue, secret, undefined, nowMs);
  return verified?.anonId ?? null;
}

/**
 * Resolves the current actor from Next.js Server Component headers
 * without issuing unsolicited anonymous cookies.
 */
export async function resolveServerActor(
  incomingHeaders: Headers,
  options: Omit<ResolveActorOptions, 'issueAnonIfMissing'> = {},
): Promise<ResolvedRequestActor> {
  const request = new Request('http://localhost/', { headers: incomingHeaders });
  return resolveRequestActor(request, { ...options, issueAnonIfMissing: false });
}

export function applySetCookieHeaders(
  response: Response,
  setCookieHeaders: readonly string[],
): Response {
  if (setCookieHeaders.length === 0) return response;
  const headers = new Headers(response.headers);
  for (const cookie of setCookieHeaders) {
    headers.append('Set-Cookie', cookie);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
