import 'server-only';

import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { schema, type AppSchema } from './schema';

export type AppDatabase = NodePgDatabase<AppSchema>;

interface GlobalDbCache {
  url: string;
  pool: Pool;
  db: AppDatabase;
}

const globalForDb = globalThis as typeof globalThis & {
  __openPortfolioPgCache?: GlobalDbCache;
};

// Runtime prefers Prisma Postgres pooled connection, falling back to direct DATABASE_URL or POSTGRES_URL.
export function resolveDatabaseUrl(
  env: Record<string, string | undefined> = process.env,
): string | null {
  return (
    env.DATABASE_URL_POOLED?.trim() ||
    env.DATABASE_URL?.trim() ||
    env.POSTGRES_URL?.trim() ||
    null
  );
}

export function isDatabaseConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return resolveDatabaseUrl(env) !== null;
}

// Reuses a small pg Pool on globalThis for Vercel Fluid Compute and dev HMR without leaking connections.
export function getDb(env: Record<string, string | undefined> = process.env): AppDatabase | null {
  const url = resolveDatabaseUrl(env);
  if (!url) return null;

  const existing = globalForDb.__openPortfolioPgCache;
  if (existing && existing.url === url) {
    return existing.db;
  }

  const pool = new Pool({
    connectionString: url,
    max: 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
  });
  const db = drizzle(pool, { schema });
  globalForDb.__openPortfolioPgCache = { url, pool, db };
  return db;
}

export function resetDbCacheForTesting(): void {
  const existing = globalForDb.__openPortfolioPgCache;
  if (existing) {
    void existing.pool.end().catch(() => {});
    delete globalForDb.__openPortfolioPgCache;
  }
}

export { schema };
