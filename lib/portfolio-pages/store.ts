import 'server-only';

import { randomInt, randomUUID } from 'node:crypto';
import { and, desc, eq, gt, isNotNull, isNull, lt, ne, or, type SQL } from 'drizzle-orm';
import type { AnyPgColumn, PgDatabase, PgTable } from 'drizzle-orm/pg-core';
import { getDb, resolveDatabaseUrl, schema } from '@/lib/db';
import { PageSpecV1Schema, type PageSpecV1, type PageVisibility } from './spec';

export const DRAFT_TTL_DAYS = 7;
export const PUBLISHED_TTL_DAYS = 30;
export const MAX_ANON_ACTIVE_PAGES = 10;
export const PAGE_SLUG_LENGTH = 12;
export const PAGE_SLUG_RE = /^[a-z0-9]{8,32}$/;

const SLUG_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_SLUG_ATTEMPTS = 3;
const MAX_IN_MEMORY_PAGES = 500;

export function generatePageSlug(length = PAGE_SLUG_LENGTH): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += SLUG_ALPHABET[randomInt(0, SLUG_ALPHABET.length)];
  }
  return out;
}

export class PortfolioPageLimitError extends Error {
  readonly limit: number;

  constructor(limit: number) {
    super(`Maximum of ${limit} active pages reached. Delete an existing page first.`);
    this.name = 'PortfolioPageLimitError';
    this.limit = limit;
  }
}

export interface PortfolioPageRecord {
  id: string;
  slug: string;
  ownerAnonId: string;
  sourceSessionId: string | null;
  title: string;
  visibility: PageVisibility;
  primaryAddress: string;
  walletAddresses: string[];
  specVersion: number;
  spec: PageSpecV1;
  revision: number;
  isTemplate: boolean;
  publishedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePortfolioPageInput {
  ownerAnonId: string;
  spec: PageSpecV1;
  sourceSessionId?: string | null;
}

export interface ListPortfolioPagesOptions {
  limit?: number;
}

export interface PortfolioPageStore {
  createPage(input: CreatePortfolioPageInput): Promise<PortfolioPageRecord>;
  listPagesByOwner(
    ownerAnonId: string,
    options?: ListPortfolioPagesOptions,
  ): Promise<PortfolioPageRecord[]>;
  getPageByIdForOwner(id: string, ownerAnonId: string): Promise<PortfolioPageRecord | null>;
  getPublicPageBySlug(slug: string): Promise<PortfolioPageRecord | null>;
  updatePageSpec(
    id: string,
    ownerAnonId: string,
    spec: PageSpecV1,
  ): Promise<PortfolioPageRecord | null>;
  setPageVisibility(
    id: string,
    ownerAnonId: string,
    visibility: PageVisibility,
  ): Promise<PortfolioPageRecord | null>;
  deletePage(id: string, ownerAnonId: string): Promise<{ deleted: boolean; slug?: string }>;
  pruneExpiredAnonymousPages(): Promise<{ deletedCount: number }>;
}

export interface DrizzlePortfolioPagesTable extends PgTable {
  id: AnyPgColumn;
  slug: AnyPgColumn;
  ownerAnonId: AnyPgColumn;
  sourceSessionId: AnyPgColumn;
  title: AnyPgColumn;
  visibility: AnyPgColumn;
  primaryAddress: AnyPgColumn;
  walletAddresses: AnyPgColumn;
  specVersion: AnyPgColumn;
  specJson: AnyPgColumn;
  revision: AnyPgColumn;
  isTemplate: AnyPgColumn;
  publishedAt: AnyPgColumn;
  expiresAt: AnyPgColumn;
  createdAt: AnyPgColumn;
  updatedAt: AnyPgColumn;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type DrizzlePagePgDb = Pick<PgDatabase<any, any, any>, 'select' | 'insert' | 'update' | 'delete'>;

export interface DrizzlePortfolioPageStoreOptions {
  db: DrizzlePagePgDb;
  table: DrizzlePortfolioPagesTable;
  now?: () => Date;
  generateId?: () => string;
  generateSlug?: () => string;
  maxActivePages?: number;
}

interface PortfolioPageRow {
  id: string;
  slug: string;
  ownerAnonId: string;
  sourceSessionId: string | null;
  title: string;
  visibility: string;
  primaryAddress: string;
  walletAddresses: string[];
  specVersion: number;
  specJson: PageSpecV1;
  revision: number;
  isTemplate: boolean;
  publishedAt: Date | string | null;
  expiresAt: Date | string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

function addDays(base: Date, days: number): Date {
  return new Date(base.getTime() + days * DAY_MS);
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toNullableIso(value: Date | string | null): string | null {
  return value == null ? null : toIsoString(value);
}

function normalizeVisibility(raw: string): PageVisibility {
  return raw === 'unlisted' || raw === 'public' ? raw : 'draft';
}

function mapRow(row: PortfolioPageRow): PortfolioPageRecord {
  return {
    id: row.id,
    slug: row.slug,
    ownerAnonId: row.ownerAnonId,
    sourceSessionId: row.sourceSessionId ?? null,
    title: row.title,
    visibility: normalizeVisibility(row.visibility),
    primaryAddress: row.primaryAddress,
    walletAddresses: [...row.walletAddresses],
    specVersion: row.specVersion,
    spec: row.specJson,
    revision: row.revision,
    isTemplate: Boolean(row.isTemplate),
    publishedAt: toNullableIso(row.publishedAt),
    expiresAt: toNullableIso(row.expiresAt),
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
  };
}

function getPgErrorCode(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const direct = (error as { code?: unknown }).code;
  if (typeof direct === 'string') return direct;
  const cause = (error as { cause?: unknown }).cause;
  if (cause && typeof cause === 'object') {
    const causeCode = (cause as { code?: unknown }).code;
    if (typeof causeCode === 'string') return causeCode;
  }
  return null;
}

/**
 * Detects PostgreSQL undefined_table (42P01) so unmigrated preview deployments
 * degrade cleanly to 404 on /p/[slug] rather than surfacing 500 errors.
 */
export function isMissingRelationError(error: unknown): boolean {
  if (getPgErrorCode(error) === '42P01') return true;
  const message =
    error instanceof Error
      ? `${error.message} ${error.cause instanceof Error ? error.cause.message : ''}`
      : String(error ?? '');
  return /relation\s+"?portfolio_pages"?\s+does\s+not\s+exist/i.test(message);
}

function isUniqueViolation(error: unknown): boolean {
  return getPgErrorCode(error) === '23505';
}

export class DrizzlePortfolioPageStore implements PortfolioPageStore {
  private readonly db: DrizzlePagePgDb;
  private readonly table: DrizzlePortfolioPagesTable;
  private readonly now: () => Date;
  private readonly generateId: () => string;
  private readonly generateSlug: () => string;
  private readonly maxActivePages: number;

  constructor(options: DrizzlePortfolioPageStoreOptions) {
    this.db = options.db;
    this.table = options.table;
    this.now = options.now ?? (() => new Date());
    this.generateId = options.generateId ?? randomUUID;
    this.generateSlug = options.generateSlug ?? generatePageSlug;
    this.maxActivePages = options.maxActivePages ?? MAX_ANON_ACTIVE_PAGES;
  }

  private notExpiredCondition(now: Date): SQL {
    return or(isNull(this.table.expiresAt), gt(this.table.expiresAt, now))!;
  }

  async createPage(input: CreatePortfolioPageInput): Promise<PortfolioPageRecord> {
    const spec = PageSpecV1Schema.parse(input.spec);
    const now = this.now();

    const active = (await this.db
      .select({ id: this.table.id })
      .from(this.table)
      .where(and(eq(this.table.ownerAnonId, input.ownerAnonId), this.notExpiredCondition(now)))
      .limit(this.maxActivePages)) as Array<{ id: string }>;

    if (active.length >= this.maxActivePages) {
      throw new PortfolioPageLimitError(this.maxActivePages);
    }

    const id = this.generateId();
    const walletAddresses = spec.wallets.map((w) => w.address);
    const primaryAddress = walletAddresses[0];
    const expiresAt = addDays(now, DRAFT_TTL_DAYS);

    for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt += 1) {
      const slug = this.generateSlug();
      try {
        const rows = (await this.db
          .insert(this.table)
          .values({
            id,
            slug,
            ownerAnonId: input.ownerAnonId,
            sourceSessionId: input.sourceSessionId ?? null,
            title: spec.title,
            visibility: 'draft',
            primaryAddress,
            walletAddresses,
            specVersion: 1,
            specJson: spec,
            revision: 1,
            isTemplate: false,
            publishedAt: null,
            expiresAt,
            createdAt: now,
            updatedAt: now,
          })
          .returning()) as unknown as PortfolioPageRow[];

        const created = rows[0];
        if (created) return mapRow(created);

        return {
          id,
          slug,
          ownerAnonId: input.ownerAnonId,
          sourceSessionId: input.sourceSessionId ?? null,
          title: spec.title,
          visibility: 'draft',
          primaryAddress,
          walletAddresses,
          specVersion: 1,
          spec,
          revision: 1,
          isTemplate: false,
          publishedAt: null,
          expiresAt: expiresAt.toISOString(),
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        };
      } catch (error) {
        if (isUniqueViolation(error) && attempt < MAX_SLUG_ATTEMPTS - 1) {
          continue;
        }
        throw error;
      }
    }

    throw new Error('Failed to generate a unique page slug.');
  }

  async listPagesByOwner(
    ownerAnonId: string,
    options?: ListPortfolioPagesOptions,
  ): Promise<PortfolioPageRecord[]> {
    const now = this.now();
    const limit = Math.min(50, Math.max(1, options?.limit ?? 20));
    const rows = (await this.db
      .select()
      .from(this.table)
      .where(and(eq(this.table.ownerAnonId, ownerAnonId), this.notExpiredCondition(now)))
      .orderBy(desc(this.table.updatedAt), desc(this.table.id))
      .limit(limit)) as unknown as PortfolioPageRow[];

    return rows.map(mapRow);
  }

  async getPageByIdForOwner(
    id: string,
    ownerAnonId: string,
  ): Promise<PortfolioPageRecord | null> {
    const now = this.now();
    const rows = (await this.db
      .select()
      .from(this.table)
      .where(
        and(
          eq(this.table.id, id),
          eq(this.table.ownerAnonId, ownerAnonId),
          this.notExpiredCondition(now),
        ),
      )
      .limit(1)) as unknown as PortfolioPageRow[];

    return rows[0] ? mapRow(rows[0]) : null;
  }

  async getPublicPageBySlug(slug: string): Promise<PortfolioPageRecord | null> {
    if (!PAGE_SLUG_RE.test(slug)) return null;
    const now = this.now();
    const rows = (await this.db
      .select()
      .from(this.table)
      .where(
        and(
          eq(this.table.slug, slug),
          ne(this.table.visibility, 'draft'),
          this.notExpiredCondition(now),
        ),
      )
      .limit(1)) as unknown as PortfolioPageRow[];

    return rows[0] ? mapRow(rows[0]) : null;
  }

  async updatePageSpec(
    id: string,
    ownerAnonId: string,
    rawSpec: PageSpecV1,
  ): Promise<PortfolioPageRecord | null> {
    const spec = PageSpecV1Schema.parse(rawSpec);
    const existing = await this.getPageByIdForOwner(id, ownerAnonId);
    if (!existing) return null;

    const now = this.now();
    const ttlDays = existing.visibility === 'draft' ? DRAFT_TTL_DAYS : PUBLISHED_TTL_DAYS;
    const walletAddresses = spec.wallets.map((w) => w.address);

    const rows = (await this.db
      .update(this.table)
      .set({
        title: spec.title,
        primaryAddress: walletAddresses[0],
        walletAddresses,
        specVersion: 1,
        specJson: spec,
        revision: existing.revision + 1,
        expiresAt: addDays(now, ttlDays),
        updatedAt: now,
      })
      .where(
        and(
          eq(this.table.id, id),
          eq(this.table.ownerAnonId, ownerAnonId),
          this.notExpiredCondition(now),
        ),
      )
      .returning()) as unknown as PortfolioPageRow[];

    return rows[0] ? mapRow(rows[0]) : null;
  }

  async setPageVisibility(
    id: string,
    ownerAnonId: string,
    visibility: PageVisibility,
  ): Promise<PortfolioPageRecord | null> {
    const existing = await this.getPageByIdForOwner(id, ownerAnonId);
    if (!existing) return null;

    const now = this.now();
    const isPublishing = visibility !== 'draft';
    const nextPublishedAt = isPublishing
      ? existing.publishedAt
        ? new Date(existing.publishedAt)
        : now
      : existing.publishedAt
        ? new Date(existing.publishedAt)
        : null;
    const nextExpiresAt = addDays(now, isPublishing ? PUBLISHED_TTL_DAYS : DRAFT_TTL_DAYS);

    const rows = (await this.db
      .update(this.table)
      .set({
        visibility,
        publishedAt: nextPublishedAt,
        expiresAt: nextExpiresAt,
        revision: existing.revision + 1,
        updatedAt: now,
      })
      .where(
        and(
          eq(this.table.id, id),
          eq(this.table.ownerAnonId, ownerAnonId),
          this.notExpiredCondition(now),
        ),
      )
      .returning()) as unknown as PortfolioPageRow[];

    return rows[0] ? mapRow(rows[0]) : null;
  }

  async deletePage(
    id: string,
    ownerAnonId: string,
  ): Promise<{ deleted: boolean; slug?: string }> {
    const rows = (await this.db
      .delete(this.table)
      .where(and(eq(this.table.id, id), eq(this.table.ownerAnonId, ownerAnonId)))
      .returning({ id: this.table.id, slug: this.table.slug })) as Array<{
      id: string;
      slug: string;
    }>;

    if (rows.length === 0) {
      return { deleted: false };
    }
    return { deleted: true, slug: rows[0].slug };
  }

  async pruneExpiredAnonymousPages(): Promise<{ deletedCount: number }> {
    const now = this.now();
    const deleted = (await this.db
      .delete(this.table)
      .where(and(isNotNull(this.table.expiresAt), lt(this.table.expiresAt, now)))
      .returning({ id: this.table.id })) as Array<{ id: string }>;

    return { deletedCount: deleted.length };
  }
}

export interface InMemoryPortfolioPageStoreOptions {
  now?: () => Date;
  generateId?: () => string;
  generateSlug?: () => string;
  maxActivePages?: number;
  maxEntries?: number;
}

export class InMemoryPortfolioPageStore implements PortfolioPageStore {
  private readonly pages = new Map<string, PortfolioPageRecord>();
  private readonly slugIndex = new Map<string, string>();
  private readonly now: () => Date;
  private readonly generateId: () => string;
  private readonly generateSlug: () => string;
  private readonly maxActivePages: number;
  private readonly maxEntries: number;

  constructor(options: InMemoryPortfolioPageStoreOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.generateId = options.generateId ?? randomUUID;
    this.generateSlug = options.generateSlug ?? generatePageSlug;
    this.maxActivePages = options.maxActivePages ?? MAX_ANON_ACTIVE_PAGES;
    this.maxEntries = options.maxEntries ?? MAX_IN_MEMORY_PAGES;
  }

  private isExpired(record: PortfolioPageRecord, nowMs: number): boolean {
    if (!record.expiresAt) return false;
    return Date.parse(record.expiresAt) <= nowMs;
  }

  private evictIfNeeded(nowMs: number): void {
    if (this.pages.size < this.maxEntries) return;
    for (const [id, rec] of this.pages.entries()) {
      if (this.isExpired(rec, nowMs)) {
        this.pages.delete(id);
        this.slugIndex.delete(rec.slug);
      }
    }
    while (this.pages.size >= this.maxEntries) {
      let oldest: PortfolioPageRecord | null = null;
      for (const rec of this.pages.values()) {
        if (!oldest || rec.updatedAt < oldest.updatedAt) {
          oldest = rec;
        }
      }
      if (!oldest) break;
      this.pages.delete(oldest.id);
      this.slugIndex.delete(oldest.slug);
    }
  }

  private clone(rec: PortfolioPageRecord): PortfolioPageRecord {
    return structuredClone(rec);
  }

  async createPage(input: CreatePortfolioPageInput): Promise<PortfolioPageRecord> {
    const spec = PageSpecV1Schema.parse(input.spec);
    const now = this.now();
    const nowMs = now.getTime();

    let activeCount = 0;
    for (const rec of this.pages.values()) {
      if (rec.ownerAnonId === input.ownerAnonId && !this.isExpired(rec, nowMs)) {
        activeCount += 1;
      }
    }
    if (activeCount >= this.maxActivePages) {
      throw new PortfolioPageLimitError(this.maxActivePages);
    }

    this.evictIfNeeded(nowMs);

    let slug = '';
    for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt += 1) {
      const candidate = this.generateSlug();
      if (!this.slugIndex.has(candidate)) {
        slug = candidate;
        break;
      }
    }
    if (!slug) {
      throw new Error('Failed to generate a unique page slug.');
    }

    const id = this.generateId();
    const walletAddresses = spec.wallets.map((w) => w.address);
    const record: PortfolioPageRecord = {
      id,
      slug,
      ownerAnonId: input.ownerAnonId,
      sourceSessionId: input.sourceSessionId ?? null,
      title: spec.title,
      visibility: 'draft',
      primaryAddress: walletAddresses[0],
      walletAddresses,
      specVersion: 1,
      spec,
      revision: 1,
      isTemplate: false,
      publishedAt: null,
      expiresAt: addDays(now, DRAFT_TTL_DAYS).toISOString(),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };

    this.pages.set(id, record);
    this.slugIndex.set(slug, id);
    return this.clone(record);
  }

  async listPagesByOwner(
    ownerAnonId: string,
    options?: ListPortfolioPagesOptions,
  ): Promise<PortfolioPageRecord[]> {
    const nowMs = this.now().getTime();
    const limit = Math.min(50, Math.max(1, options?.limit ?? 20));
    const owned = [...this.pages.values()]
      .filter((r) => r.ownerAnonId === ownerAnonId && !this.isExpired(r, nowMs))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))
      .slice(0, limit);
    return owned.map((r) => this.clone(r));
  }

  async getPageByIdForOwner(
    id: string,
    ownerAnonId: string,
  ): Promise<PortfolioPageRecord | null> {
    const rec = this.pages.get(id);
    if (!rec || rec.ownerAnonId !== ownerAnonId) return null;
    if (this.isExpired(rec, this.now().getTime())) return null;
    return this.clone(rec);
  }

  async getPublicPageBySlug(slug: string): Promise<PortfolioPageRecord | null> {
    if (!PAGE_SLUG_RE.test(slug)) return null;
    const id = this.slugIndex.get(slug);
    if (!id) return null;
    const rec = this.pages.get(id);
    if (!rec || rec.visibility === 'draft') return null;
    if (this.isExpired(rec, this.now().getTime())) return null;
    return this.clone(rec);
  }

  async updatePageSpec(
    id: string,
    ownerAnonId: string,
    rawSpec: PageSpecV1,
  ): Promise<PortfolioPageRecord | null> {
    const spec = PageSpecV1Schema.parse(rawSpec);
    const rec = this.pages.get(id);
    const now = this.now();
    if (!rec || rec.ownerAnonId !== ownerAnonId || this.isExpired(rec, now.getTime())) {
      return null;
    }

    const ttlDays = rec.visibility === 'draft' ? DRAFT_TTL_DAYS : PUBLISHED_TTL_DAYS;
    const walletAddresses = spec.wallets.map((w) => w.address);
    const updated: PortfolioPageRecord = {
      ...rec,
      title: spec.title,
      primaryAddress: walletAddresses[0],
      walletAddresses,
      specVersion: 1,
      spec,
      revision: rec.revision + 1,
      expiresAt: addDays(now, ttlDays).toISOString(),
      updatedAt: now.toISOString(),
    };

    this.pages.set(id, updated);
    return this.clone(updated);
  }

  async setPageVisibility(
    id: string,
    ownerAnonId: string,
    visibility: PageVisibility,
  ): Promise<PortfolioPageRecord | null> {
    const rec = this.pages.get(id);
    const now = this.now();
    if (!rec || rec.ownerAnonId !== ownerAnonId || this.isExpired(rec, now.getTime())) {
      return null;
    }

    const isPublishing = visibility !== 'draft';
    const updated: PortfolioPageRecord = {
      ...rec,
      visibility,
      publishedAt: isPublishing ? (rec.publishedAt ?? now.toISOString()) : rec.publishedAt,
      expiresAt: addDays(now, isPublishing ? PUBLISHED_TTL_DAYS : DRAFT_TTL_DAYS).toISOString(),
      revision: rec.revision + 1,
      updatedAt: now.toISOString(),
    };

    this.pages.set(id, updated);
    return this.clone(updated);
  }

  async deletePage(
    id: string,
    ownerAnonId: string,
  ): Promise<{ deleted: boolean; slug?: string }> {
    const rec = this.pages.get(id);
    if (!rec || rec.ownerAnonId !== ownerAnonId) {
      return { deleted: false };
    }
    this.pages.delete(id);
    this.slugIndex.delete(rec.slug);
    return { deleted: true, slug: rec.slug };
  }

  async pruneExpiredAnonymousPages(): Promise<{ deletedCount: number }> {
    const nowMs = this.now().getTime();
    let deletedCount = 0;
    for (const [id, rec] of this.pages.entries()) {
      if (rec.expiresAt && Date.parse(rec.expiresAt) < nowMs) {
        this.pages.delete(id);
        this.slugIndex.delete(rec.slug);
        deletedCount += 1;
      }
    }
    return { deletedCount };
  }
}

let fallbackMemoryStore: InMemoryPortfolioPageStore | null = null;
let cachedDbUrl: string | null = null;
let cachedDrizzleStore: PortfolioPageStore | null = null;
let testPageStoreOverride: PortfolioPageStore | null = null;

export function getPortfolioPageStore(
  env: Record<string, string | undefined> = process.env,
): PortfolioPageStore {
  if (testPageStoreOverride) {
    return testPageStoreOverride;
  }

  const dbUrl = resolveDatabaseUrl(env);
  const db = getDb(env);
  if (db && dbUrl) {
    if (cachedDrizzleStore && cachedDbUrl === dbUrl) {
      return cachedDrizzleStore;
    }
    cachedDbUrl = dbUrl;
    cachedDrizzleStore = new DrizzlePortfolioPageStore({
      db,
      table: schema.portfolioPages,
    });
    return cachedDrizzleStore;
  }

  if (!fallbackMemoryStore) {
    fallbackMemoryStore = new InMemoryPortfolioPageStore();
  }
  return fallbackMemoryStore;
}

export function setPortfolioPageStoreForTesting(store: PortfolioPageStore | null): void {
  testPageStoreOverride = store;
  fallbackMemoryStore = null;
  cachedDbUrl = null;
  cachedDrizzleStore = null;
}

export function hasPortfolioPageStoreOverrideForTesting(): boolean {
  return testPageStoreOverride !== null;
}
