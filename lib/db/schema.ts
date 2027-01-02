import { asc, desc, sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import type { StoredMessagePart, TokenUsageSummary } from '@/lib/agent-core';
import type { PageSpecV1, PageVisibility } from '@/lib/portfolio-pages/spec';

// Better Auth standard PostgreSQL tables.
export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').default(false).notNull(),
  image: text('image'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (table) => [index('session_user_id_idx').on(table.userId)],
);

export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('account_user_id_idx').on(table.userId)],
);

export const verification = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('verification_identifier_idx').on(table.identifier)],
);

// Agent Core persistence tables (anonymous ownership + idempotent claim on login).
export const agentSessions = pgTable(
  'agent_sessions',
  {
    id: text('id').primaryKey(),
    ownerUserId: text('owner_user_id').references(() => user.id, { onDelete: 'set null' }),
    ownerAnonId: text('owner_anon_id'),
    scopeKey: text('scope_key'),
    title: text('title'),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('agent_sessions_owner_user_updated_idx').on(table.ownerUserId, desc(table.updatedAt)),
    index('agent_sessions_owner_anon_unclaimed_updated_idx')
      .on(table.ownerAnonId, desc(table.updatedAt))
      .where(sql`${table.ownerUserId} IS NULL`),
    index('agent_sessions_scope_key_idx').on(table.scopeKey),
  ],
);

export const agentMessages = pgTable(
  'agent_messages',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => agentSessions.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    partsJson: jsonb('parts_json').$type<StoredMessagePart[]>().notNull(),
    usageJson: jsonb('usage_json').$type<TokenUsageSummary>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('agent_messages_session_created_idx').on(table.sessionId, asc(table.createdAt))],
);

export const portfolioPages = pgTable(
  'portfolio_pages',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull().unique(),
    ownerAnonId: text('owner_anon_id').notNull(),
    sourceSessionId: text('source_session_id').references(() => agentSessions.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    visibility: text('visibility').$type<PageVisibility>().default('draft').notNull(),
    primaryAddress: text('primary_address').notNull(),
    walletAddresses: text('wallet_addresses').array().notNull(),
    specVersion: integer('spec_version').default(1).notNull(),
    specJson: jsonb('spec_json').$type<PageSpecV1>().notNull(),
    revision: integer('revision').default(1).notNull(),
    isTemplate: boolean('is_template').default(false).notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('portfolio_pages_owner_anon_updated_idx').on(table.ownerAnonId, desc(table.updatedAt)),
    index('portfolio_pages_source_session_idx').on(table.sourceSessionId),
    index('portfolio_pages_expires_at_idx')
      .on(table.expiresAt)
      .where(sql`${table.expiresAt} IS NOT NULL`),
    index('portfolio_pages_deleted_at_idx')
      .on(table.deletedAt)
      .where(sql`${table.deletedAt} IS NOT NULL`),
  ],
);

export const schema = {
  user,
  session,
  account,
  verification,
  agentSessions,
  agentMessages,
  portfolioPages,
};

export type AppSchema = typeof schema;
