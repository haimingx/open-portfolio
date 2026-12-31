import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './lib/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    // Prisma Postgres exposes direct migration URL in DATABASE_URL / POSTGRES_URL (pooled runtime is in DATABASE_URL_POOLED).
    url: process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.DATABASE_URL_UNPOOLED || '',
  },
});
