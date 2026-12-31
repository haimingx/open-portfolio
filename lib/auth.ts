import 'server-only';

import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { createAuthMiddleware } from 'better-auth/api';
import { nextCookies } from 'better-auth/next-js';
import {
  DEFAULT_ANON_COOKIE_NAME,
  createDrizzleSessionStore,
  parseCookieHeader,
  verifyAnonToken,
} from '@/lib/agent-core';
import { getDb, isDatabaseConfigured, resolveDatabaseUrl, schema } from '@/lib/db';

export interface AuthCapabilities {
  persistenceEnabled: boolean;
  authEnabled: boolean;
  providers: {
    google: boolean;
    twitter: boolean;
  };
}

export function getAuthCapabilities(
  env: Record<string, string | undefined> = process.env,
): AuthCapabilities {
  const persistenceEnabled = isDatabaseConfigured(env);
  const hasSecret = Boolean(env.BETTER_AUTH_SECRET?.trim());
  const google = Boolean(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim());
  const twitter = Boolean(env.TWITTER_CLIENT_ID?.trim() && env.TWITTER_CLIENT_SECRET?.trim());

  return {
    persistenceEnabled,
    authEnabled: persistenceEnabled && hasSecret,
    providers: { google, twitter },
  };
}

function buildAuthInstance(env: Record<string, string | undefined>) {
  const db = getDb(env);
  const secret = env.BETTER_AUTH_SECRET?.trim();
  if (!db || !secret) return null;

  const socialProviders: Record<string, { clientId: string; clientSecret: string }> = {};
  if (env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim()) {
    socialProviders.google = {
      clientId: env.GOOGLE_CLIENT_ID.trim(),
      clientSecret: env.GOOGLE_CLIENT_SECRET.trim(),
    };
  }
  if (env.TWITTER_CLIENT_ID?.trim() && env.TWITTER_CLIENT_SECRET?.trim()) {
    socialProviders.twitter = {
      clientId: env.TWITTER_CLIENT_ID.trim(),
      clientSecret: env.TWITTER_CLIENT_SECRET.trim(),
    };
  }

  const sessionStore = createDrizzleSessionStore({
    db,
    tables: { sessions: schema.agentSessions, messages: schema.agentMessages },
  });
  const anonSecret = env.AGENT_ANON_SECRET?.trim() || secret;

  return betterAuth({
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
      },
    }),
    secret,
    ...(env.BETTER_AUTH_URL?.trim() ? { baseURL: env.BETTER_AUTH_URL.trim() } : {}),
    socialProviders,
    plugins: [nextCookies()],
    hooks: {
      after: createAuthMiddleware(async (ctx) => {
        if (!ctx.path.startsWith('/callback/') && !ctx.path.startsWith('/sign-in/')) {
          return;
        }
        const userId = ctx.context.newSession?.user?.id;
        if (!userId) return;

        const cookieHeader = ctx.getHeader('cookie') ?? ctx.headers?.get('cookie');
        const rawToken = parseCookieHeader(cookieHeader, DEFAULT_ANON_COOKIE_NAME);
        const verified = verifyAnonToken(rawToken, anonSecret);
        if (!verified) return;

        try {
          await sessionStore.mergeAnonymousOwner(verified.anonId, userId);
          ctx.setCookie(DEFAULT_ANON_COOKIE_NAME, '', {
            maxAge: 0,
            path: '/',
            httpOnly: true,
            sameSite: 'lax',
            secure: env.NODE_ENV === 'production',
          });
        } catch (error) {
          // Do not block sign-in; resolveRequestActor performs idempotent fallback merge on next request.
          console.error('open-portfolio: post-login anonymous session merge failed', error);
        }
      }),
    },
  });
}

export type AppAuth = NonNullable<ReturnType<typeof buildAuthInstance>>;

let cachedCacheKey: string | null = null;
let cachedAuth: AppAuth | null = null;

export function getAuth(env: Record<string, string | undefined> = process.env): AppAuth | null {
  const dbUrl = resolveDatabaseUrl(env);
  const key = [
    dbUrl ?? '',
    env.BETTER_AUTH_SECRET?.trim() ?? '',
    env.BETTER_AUTH_URL?.trim() ?? '',
    env.GOOGLE_CLIENT_ID?.trim() ?? '',
    env.TWITTER_CLIENT_ID?.trim() ?? '',
    env.AGENT_ANON_SECRET?.trim() ?? '',
  ].join('|');

  if (!dbUrl || !env.BETTER_AUTH_SECRET?.trim()) {
    return null;
  }

  if (cachedAuth && cachedCacheKey === key) {
    return cachedAuth;
  }

  const instance = buildAuthInstance(env);
  cachedCacheKey = key;
  cachedAuth = instance;
  return instance;
}

export function resetAuthCacheForTesting(): void {
  cachedCacheKey = null;
  cachedAuth = null;
}
