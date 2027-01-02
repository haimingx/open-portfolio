import 'server-only';

import { randomInt, randomUUID } from 'node:crypto';
import { and, desc, eq, gt, isNotNull, isNull, lt, ne, or, type SQL } from 'drizzle-orm';
import type { AnyPgColumn, PgDatabase, PgTable } from 'drizzle-orm/pg-core';
import { getDb, resolveDatabaseUrl, schema } from '@/lib/db';
import type { PageVisibility } from './constants';
import { PageSpecV1Schema, type PageSpecV1 } from './spec';

export const DRAFT_TTL_DAYS = 7;
export const PUBLISHED_TTL_DAYS = 30;
export const SOFT_DELETE_RETENTION_DAYS = 7;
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
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GetPageForOwnerOptions {
  includeDeleted?: boolean;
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
  getPageByIdForOwner(
    id: string,
    ownerAnonId: string,
    options?: GetPageForOwnerOptions,
  ): Promise<PortfolioPageRecord | null>;
  getPageBySlugForOwner(
    slug: string,
    ownerAnonId: string,
    options?: GetPageForOwnerOptions,
  ): Promise<PortfolioPageRecord | null>;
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
  restorePage(id: string, ownerAnonId: string): Promise<PortfolioPageRecord | null>;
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
  deletedAt: AnyPgColumn;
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
  deletedAt: Date | string | null;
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
    deletedAt: toNullableIso(row.deletedAt ?? null),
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
 * degrade cleanly to 404 on /folio/[slug] rather than surfacing 500 errors.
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

function buildNewPageRow(
  id: string,
  slug: string,
  ownerAnonId: string,
  sourceSessionId: string | null | undefined,
  spec: PageSpecV1,
  now: Date,
): PortfolioPageRow {
  const walletAddresses = spec.wallets.map((w) => w.address);
  return {
    id,
    slug,
    ownerAnonId,
    sourceSessionId: sourceSessionId ?? null,
    title: spec.title,
    visibility: 'draft',
    primaryAddress: walletAddresses[0] ?? '',
    walletAddresses,
    specVersion: 1,
    specJson: spec,
    revision: 1,
    isTemplate: false,
    publishedAt: null,
    expiresAt: addDays(now, DRAFT_TTL_DAYS),
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

function buildSpecUpdateRow(
  existing: Pick<PortfolioPageRecord, 'visibility' | 'revision'>,
  spec: PageSpecV1,
  now: Date,
) {
  const ttlDays = existing.visibility === 'draft' ? DRAFT_TTL_DAYS : PUBLISHED_TTL_DAYS;
  const walletAddresses = spec.wallets.map((w) => w.address);
  return {
    title: spec.title,
    primaryAddress: walletAddresses[0] ?? '',
    walletAddresses,
    specVersion: 1,
    specJson: spec,
    revision: existing.revision + 1,
    expiresAt: addDays(now, ttlDays),
    updatedAt: now,
  };
}

function buildVisibilityUpdateRow(
  existing: Pick<PortfolioPageRecord, 'publishedAt' | 'revision'>,
  visibility: PageVisibility,
  now: Date,
) {
  const isPublishing = visibility !== 'draft';
  const existingPub = existing.publishedAt ? new Date(existing.publishedAt) : null;
  return {
    visibility,
    publishedAt: isPublishing ? (existingPub ?? now) : existingPub,
    expiresAt: addDays(now, isPublishing ? PUBLISHED_TTL_DAYS : DRAFT_TTL_DAYS),
    revision: existing.revision + 1,
    updatedAt: now,
  };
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

  private activeCondition(now: Date): SQL {
    return and(isNull(this.table.deletedAt), this.notExpiredCondition(now))!;
  }

  async createPage(input: CreatePortfolioPageInput): Promise<PortfolioPageRecord> {
    const spec = PageSpecV1Schema.parse(input.spec);
    const now = this.now();

    const active = (await this.db
      .select({ id: this.table.id })
      .from(this.table)
      .where(and(eq(this.table.ownerAnonId, input.ownerAnonId), this.activeCondition(now)))
      .limit(this.maxActivePages)) as Array<{ id: string }>;

    if (active.length >= this.maxActivePages) {
      throw new PortfolioPageLimitError(this.maxActivePages);
    }

    const id = this.generateId();

    for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt += 1) {
      const slug = this.generateSlug();
      const row = buildNewPageRow(
        id,
        slug,
        input.ownerAnonId,
        input.sourceSessionId,
        spec,
        now,
      );
      try {
        const rows = (await this.db
          .insert(this.table)
          .values(row)
          .returning()) as unknown as PortfolioPageRow[];
        return mapRow(rows[0] ?? row);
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
      .where(and(eq(this.table.ownerAnonId, ownerAnonId), this.activeCondition(now)))
      .orderBy(desc(this.table.updatedAt), desc(this.table.id))
      .limit(limit)) as unknown as PortfolioPageRow[];

    return rows.map(mapRow);
  }

  async getPageByIdForOwner(
    id: string,
    ownerAnonId: string,
    options?: GetPageForOwnerOptions,
  ): Promise<PortfolioPageRecord | null> {
    const now = this.now();
    const visibilityCond = options?.includeDeleted
      ? or(this.activeCondition(now), isNotNull(this.table.deletedAt))!
      : this.activeCondition(now);
    const rows = (await this.db
      .select()
      .from(this.table)
      .where(and(eq(this.table.id, id), eq(this.table.ownerAnonId, ownerAnonId), visibilityCond))
      .limit(1)) as unknown as PortfolioPageRow[];

    return rows[0] ? mapRow(rows[0]) : null;
  }

  async getPageBySlugForOwner(
    slug: string,
    ownerAnonId: string,
    options?: GetPageForOwnerOptions,
  ): Promise<PortfolioPageRecord | null> {
    const normalized = slug.trim().toLowerCase();
    if (!PAGE_SLUG_RE.test(normalized)) return null;
    const now = this.now();
    const visibilityCond = options?.includeDeleted
      ? or(this.activeCondition(now), isNotNull(this.table.deletedAt))!
      : this.activeCondition(now);
    const rows = (await this.db
      .select()
      .from(this.table)
      .where(
        and(
          eq(this.table.slug, normalized),
          eq(this.table.ownerAnonId, ownerAnonId),
          visibilityCond,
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
          this.activeCondition(now),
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
    const rows = (await this.db
      .update(this.table)
      .set(buildSpecUpdateRow(existing, spec, now))
      .where(
        and(
          eq(this.table.id, id),
          eq(this.table.ownerAnonId, ownerAnonId),
          this.activeCondition(now),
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
    const rows = (await this.db
      .update(this.table)
      .set(buildVisibilityUpdateRow(existing, visibility, now))
      .where(
        and(
          eq(this.table.id, id),
          eq(this.table.ownerAnonId, ownerAnonId),
          this.activeCondition(now),
        ),
      )
      .returning()) as unknown as PortfolioPageRow[];

    return rows[0] ? mapRow(rows[0]) : null;
  }

  async deletePage(
    id: string,
    ownerAnonId: string,
  ): Promise<{ deleted: boolean; slug?: string }> {
    const now = this.now();
    const rows = (await this.db
      .update(this.table)
      .set({
        deletedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(this.table.id, id),
          eq(this.table.ownerAnonId, ownerAnonId),
          isNull(this.table.deletedAt),
        ),
      )
      .returning({ id: this.table.id, slug: this.table.slug })) as Array<{
      id: string;
      slug: string;
    }>;

    if (rows.length === 0) {
      return { deleted: false };
    }
    return { deleted: true, slug: rows[0].slug };
  }

  async restorePage(id: string, ownerAnonId: string): Promise<PortfolioPageRecord | null> {
    const existing = await this.getPageByIdForOwner(id, ownerAnonId, { includeDeleted: true });
    if (!existing || !existing.deletedAt) return null;

    const now = this.now();
    const ttlDays = existing.visibility === 'draft' ? DRAFT_TTL_DAYS : PUBLISHED_TTL_DAYS;
    const rows = (await this.db
      .update(this.table)
      .set({
        deletedAt: null,
        expiresAt: addDays(now, ttlDays),
        updatedAt: now,
      })
      .where(
        and(
          eq(this.table.id, id),
          eq(this.table.ownerAnonId, ownerAnonId),
          isNotNull(this.table.deletedAt),
        ),
      )
      .returning()) as unknown as PortfolioPageRow[];

    return rows[0] ? mapRow(rows[0]) : null;
  }

  async pruneExpiredAnonymousPages(): Promise<{ deletedCount: number }> {
    const now = this.now();
    const softDeleteCutoff = new Date(now.getTime() - SOFT_DELETE_RETENTION_DAYS * DAY_MS);
    const deleted = (await this.db
      .delete(this.table)
      .where(
        or(
          and(isNotNull(this.table.expiresAt), lt(this.table.expiresAt, now)),
          and(isNotNull(this.table.deletedAt), lt(this.table.deletedAt, softDeleteCutoff)),
        ),
      )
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
      if (
        rec.ownerAnonId === input.ownerAnonId &&
        !rec.deletedAt &&
        !this.isExpired(rec, nowMs)
      ) {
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
    const record = mapRow(
      buildNewPageRow(id, slug, input.ownerAnonId, input.sourceSessionId, spec, now),
    );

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
      .filter((r) => r.ownerAnonId === ownerAnonId && !r.deletedAt && !this.isExpired(r, nowMs))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))
      .slice(0, limit);
    return owned.map((r) => this.clone(r));
  }

  async getPageByIdForOwner(
    id: string,
    ownerAnonId: string,
    options?: GetPageForOwnerOptions,
  ): Promise<PortfolioPageRecord | null> {
    const rec = this.pages.get(id);
    if (!rec || rec.ownerAnonId !== ownerAnonId) return null;
    if (rec.deletedAt) {
      return options?.includeDeleted ? this.clone(rec) : null;
    }
    if (this.isExpired(rec, this.now().getTime())) return null;
    return this.clone(rec);
  }

  async getPageBySlugForOwner(
    slug: string,
    ownerAnonId: string,
    options?: GetPageForOwnerOptions,
  ): Promise<PortfolioPageRecord | null> {
    const normalized = slug.trim().toLowerCase();
    if (!PAGE_SLUG_RE.test(normalized)) return null;
    const id = this.slugIndex.get(normalized);
    if (!id) return null;
    return this.getPageByIdForOwner(id, ownerAnonId, options);
  }

  async getPublicPageBySlug(slug: string): Promise<PortfolioPageRecord | null> {
    if (!PAGE_SLUG_RE.test(slug)) return null;
    const id = this.slugIndex.get(slug);
    if (!id) return null;
    const rec = this.pages.get(id);
    if (!rec || rec.deletedAt || rec.visibility === 'draft') return null;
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
    if (
      !rec ||
      rec.ownerAnonId !== ownerAnonId ||
      rec.deletedAt ||
      this.isExpired(rec, now.getTime())
    ) {
      return null;
    }

    const patch = buildSpecUpdateRow(rec, spec, now);
    const updated: PortfolioPageRecord = {
      ...rec,
      title: patch.title,
      primaryAddress: patch.primaryAddress,
      walletAddresses: patch.walletAddresses,
      specVersion: patch.specVersion,
      spec: patch.specJson,
      revision: patch.revision,
      expiresAt: patch.expiresAt.toISOString(),
      updatedAt: patch.updatedAt.toISOString(),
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
    if (
      !rec ||
      rec.ownerAnonId !== ownerAnonId ||
      rec.deletedAt ||
      this.isExpired(rec, now.getTime())
    ) {
      return null;
    }

    const patch = buildVisibilityUpdateRow(rec, visibility, now);
    const updated: PortfolioPageRecord = {
      ...rec,
      visibility: patch.visibility,
      publishedAt: toNullableIso(patch.publishedAt),
      expiresAt: patch.expiresAt.toISOString(),
      revision: patch.revision,
      updatedAt: patch.updatedAt.toISOString(),
    };

    this.pages.set(id, updated);
    return this.clone(updated);
  }

  async deletePage(
    id: string,
    ownerAnonId: string,
  ): Promise<{ deleted: boolean; slug?: string }> {
    const rec = this.pages.get(id);
    if (!rec || rec.ownerAnonId !== ownerAnonId || rec.deletedAt) {
      return { deleted: false };
    }
    const nowIso = this.now().toISOString();
    this.pages.set(id, { ...rec, deletedAt: nowIso, updatedAt: nowIso });
    return { deleted: true, slug: rec.slug };
  }

  async restorePage(id: string, ownerAnonId: string): Promise<PortfolioPageRecord | null> {
    const rec = this.pages.get(id);
    if (!rec || rec.ownerAnonId !== ownerAnonId || !rec.deletedAt) {
      return null;
    }
    const now = this.now();
    const ttlDays = rec.visibility === 'draft' ? DRAFT_TTL_DAYS : PUBLISHED_TTL_DAYS;
    const restored: PortfolioPageRecord = {
      ...rec,
      deletedAt: null,
      expiresAt: addDays(now, ttlDays).toISOString(),
      updatedAt: now.toISOString(),
    };
    this.pages.set(id, restored);
    return this.clone(restored);
  }

  async pruneExpiredAnonymousPages(): Promise<{ deletedCount: number }> {
    const nowMs = this.now().getTime();
    const softDeleteCutoffMs = nowMs - SOFT_DELETE_RETENTION_DAYS * DAY_MS;
    let deletedCount = 0;
    for (const [id, rec] of this.pages.entries()) {
      const expiredByTtl = Boolean(rec.expiresAt && Date.parse(rec.expiresAt) < nowMs);
      const expiredBySoftDelete = Boolean(
        rec.deletedAt && Date.parse(rec.deletedAt) < softDeleteCutoffMs,
      );
      if (expiredByTtl || expiredBySoftDelete) {
        this.pages.delete(id);
        this.slugIndex.delete(rec.slug);
        deletedCount += 1;
      }
    }
    return { deletedCount };
  }
}

const GLOBAL_PAGE_STORE_KEY = Symbol.for('open-portfolio:portfolio-page-memory-store');

interface PageStoreGlobals {
  [GLOBAL_PAGE_STORE_KEY]?: InMemoryPortfolioPageStore;
}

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

  // Share the in-memory fallback across separate Next.js RSC and Route Handler module chunks.
  const g = globalThis as PageStoreGlobals;
  if (!g[GLOBAL_PAGE_STORE_KEY]) {
    g[GLOBAL_PAGE_STORE_KEY] = new InMemoryPortfolioPageStore();
  }
  return g[GLOBAL_PAGE_STORE_KEY];
}

export function setPortfolioPageStoreForTesting(store: PortfolioPageStore | null): void {
  testPageStoreOverride = store;
  const g = globalThis as PageStoreGlobals;
  delete g[GLOBAL_PAGE_STORE_KEY];
  cachedDbUrl = null;
  cachedDrizzleStore = null;
}

export function hasPortfolioPageStoreOverrideForTesting(): boolean {
  return testPageStoreOverride !== null;
}
