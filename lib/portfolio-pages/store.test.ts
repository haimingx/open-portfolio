import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { portfolioPages } from '@/lib/db/schema';
import { PageSpecV1Schema, type PageSpecV1 } from './spec';
import {
  DRAFT_TTL_DAYS,
  DrizzlePortfolioPageStore,
  generatePageSlug,
  InMemoryPortfolioPageStore,
  isMissingRelationError,
  MAX_ANON_ACTIVE_PAGES,
  PAGE_SLUG_LENGTH,
  PAGE_SLUG_RE,
  PortfolioPageLimitError,
  PUBLISHED_TTL_DAYS,
  SOFT_DELETE_RETENTION_DAYS,
  type DrizzlePagePgDb,
  type PortfolioPageStore,
} from './store';

const ADDR_A = '0x1111111111111111111111111111111111111111';
const ADDR_B = '0x2222222222222222222222222222222222222222';
const DAY_MS = 24 * 60 * 60 * 1000;

function sampleSpec(title = 'Treasury Brief', addr = ADDR_A): PageSpecV1 {
  return PageSpecV1Schema.parse({
    schemaVersion: 1,
    title,
    wallets: [{ id: 'w1', address: addr }],
    blocks: [{ id: 'b1', type: 'narrative', tone: 'editorial', markdown: 'Live summary.' }],
  });
}

// Lightweight compiled-SQL Drizzle PostgreSQL harness mirroring lib/agent-core/drizzle-session-store.test.ts.
interface MockPageRow {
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
  publishedAt: Date | null;
  expiresAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const COL_MAP: Record<string, keyof MockPageRow> = {
  id: 'id',
  slug: 'slug',
  owner_anon_id: 'ownerAnonId',
  source_session_id: 'sourceSessionId',
  title: 'title',
  visibility: 'visibility',
  primary_address: 'primaryAddress',
  wallet_addresses: 'walletAddresses',
  spec_version: 'specVersion',
  spec_json: 'specJson',
  revision: 'revision',
  is_template: 'isTemplate',
  published_at: 'publishedAt',
  expires_at: 'expiresAt',
  deleted_at: 'deletedAt',
  created_at: 'createdAt',
  updated_at: 'updatedAt',
};

const dialect = new PgDialect();

function evalWhere(rows: MockPageRow[], condition: SQL | undefined): MockPageRow[] {
  if (!condition) return [...rows];
  const { sql: rawSql, params } = dialect.sqlToQuery(condition);

  const normalizeVal = (val: unknown): unknown => {
    if (val instanceof Date) return val.getTime();
    if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(val)) {
      const parsed = Date.parse(val);
      if (Number.isFinite(parsed)) return parsed;
    }
    return val;
  };

  const evalExpr = (expr: string, row: MockPageRow): boolean => {
    const trimmed = expr.trim();
    if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
      let depth = 0;
      let wrapsWhole = true;
      for (let i = 0; i < trimmed.length; i += 1) {
        if (trimmed[i] === '(') depth += 1;
        else if (trimmed[i] === ')') depth -= 1;
        if (depth === 0 && i < trimmed.length - 1) {
          wrapsWhole = false;
          break;
        }
      }
      if (wrapsWhole) return evalExpr(trimmed.slice(1, -1), row);
    }

    for (const op of [' or ', ' and '] as const) {
      const parts: string[] = [];
      let depth = 0;
      let start = 0;
      for (let i = 0; i < trimmed.length; i += 1) {
        if (trimmed[i] === '(') depth += 1;
        else if (trimmed[i] === ')') depth -= 1;
        if (depth === 0 && trimmed.slice(i, i + op.length).toLowerCase() === op) {
          parts.push(trimmed.slice(start, i));
          start = i + op.length;
          i += op.length - 1;
        }
      }
      if (parts.length > 0) {
        parts.push(trimmed.slice(start));
        return op === ' or '
          ? parts.some((p) => evalExpr(p, row))
          : parts.every((p) => evalExpr(p, row));
      }
    }

    const isNull = /^"[^"]+"\."([^"]+)"\s+is\s+null$/i.exec(trimmed);
    if (isNull) return row[COL_MAP[isNull[1]]] == null;

    const isNotNull = /^"[^"]+"\."([^"]+)"\s+is\s+not\s+null$/i.exec(trimmed);
    if (isNotNull) return row[COL_MAP[isNotNull[1]]] != null;

    const cmp = /^"[^"]+"\."([^"]+)"\s*(=|<>|!=|<|>)\s*\$(\d+)$/i.exec(trimmed);
    if (cmp) {
      const field = COL_MAP[cmp[1]];
      const op = cmp[2];
      const paramIdx = Number(cmp[3]) - 1;
      const lhs = normalizeVal(row[field]);
      const rhs = normalizeVal(params[paramIdx]);
      if (op === '=') return lhs === rhs;
      if (op === '<>' || op === '!=') return lhs !== rhs;
      if (lhs == null || rhs == null) return false;
      if (op === '<') return (lhs as number) < (rhs as number);
      if (op === '>') return (lhs as number) > (rhs as number);
    }

    throw new Error(`Unsupported WHERE expression in test mock: ${trimmed}`);
  };

  return rows.filter((row) => evalExpr(rawSql, row));
}

function createMockDrizzleDb() {
  const rows: MockPageRow[] = [];

  const db: DrizzlePagePgDb = {
    select: (() => ({
      from: () => {
        let whereCond: SQL | undefined;
        let limitNum: number | undefined;
        const exec = async () => {
          const filtered = evalWhere(rows, whereCond);
          filtered.sort(
            (a, b) =>
              b.updatedAt.getTime() - a.updatedAt.getTime() || b.id.localeCompare(a.id),
          );
          const sliced = limitNum !== undefined ? filtered.slice(0, limitNum) : filtered;
          return sliced.map((r) => ({ ...r }));
        };
        const builder = {
          where: (c: SQL | undefined) => {
            whereCond = c;
            return builder;
          },
          orderBy: () => builder,
          limit: (n: number) => {
            limitNum = n;
            return builder;
          },
          then: <T>(resolve: (v: MockPageRow[]) => T, reject?: (e: unknown) => T) =>
            exec().then(resolve, reject),
        };
        return builder;
      },
    })) as unknown as DrizzlePagePgDb['select'],

    insert: (() => ({
      values: (val: MockPageRow) => ({
        returning: async () => {
          if (rows.some((r) => r.slug === val.slug)) {
            const err = Object.assign(new Error('duplicate key value violates unique constraint'), {
              code: '23505',
            });
            throw err;
          }
          const inserted: MockPageRow = {
            ...val,
            walletAddresses: [...val.walletAddresses],
          };
          rows.push(inserted);
          return [{ ...inserted }];
        },
      }),
    })) as unknown as DrizzlePagePgDb['insert'],

    update: (() => ({
      set: (patch: Partial<MockPageRow>) => ({
        where: (cond: SQL | undefined) => ({
          returning: async () => {
            const matched = evalWhere(rows, cond);
            for (const row of matched) {
              Object.assign(row, patch);
            }
            return matched.map((r) => ({ ...r }));
          },
        }),
      }),
    })) as unknown as DrizzlePagePgDb['update'],

    delete: (() => ({
      where: (cond: SQL | undefined) => ({
        returning: async () => {
          const matched = evalWhere(rows, cond);
          const ids = new Set(matched.map((r) => r.id));
          for (let i = rows.length - 1; i >= 0; i -= 1) {
            if (ids.has(rows[i].id)) rows.splice(i, 1);
          }
          return matched.map((r) => ({ id: r.id, slug: r.slug }));
        },
      }),
    })) as unknown as DrizzlePagePgDb['delete'],
  };

  return { db, rows };
}

function runStoreContractSuite(
  name: string,
  createStore: (clock: { now: Date }, slugSeq?: string[]) => PortfolioPageStore,
) {
  describe(`${name} contract`, () => {
    it('creates drafts with 7-day TTL, enforces strict ownerAnonId isolation, and bumps revision on edit', async () => {
      const clock = { now: new Date('2026-06-01T00:00:00.000Z') };
      const store = createStore(clock);

      const created = await store.createPage({
        ownerAnonId: 'anon-owner',
        spec: sampleSpec('Alpha Brief'),
        sourceSessionId: 'sess-1',
      });

      expect(created.visibility).toBe('draft');
      expect(created.revision).toBe(1);
      expect(created.slug).toMatch(PAGE_SLUG_RE);
      expect(created.slug).toHaveLength(PAGE_SLUG_LENGTH);
      expect(created.publishedAt).toBeNull();
      expect(Date.parse(created.expiresAt!)).toBe(clock.now.getTime() + DRAFT_TTL_DAYS * DAY_MS);

      // Drafts are NOT visible publicly by slug
      expect(await store.getPublicPageBySlug(created.slug)).toBeNull();

      // Another anonymous actor cannot read, update, publish, or delete
      expect(await store.getPageByIdForOwner(created.id, 'anon-other')).toBeNull();
      expect(await store.listPagesByOwner('anon-other')).toEqual([]);
      expect(
        await store.updatePageSpec(created.id, 'anon-other', sampleSpec('Hijacked')),
      ).toBeNull();
      expect(await store.setPageVisibility(created.id, 'anon-other', 'unlisted')).toBeNull();
      expect(await store.deletePage(created.id, 'anon-other')).toEqual({ deleted: false });

      // Owner can read and update
      clock.now = new Date(clock.now.getTime() + DAY_MS);
      const updated = await store.updatePageSpec(
        created.id,
        'anon-owner',
        sampleSpec('Alpha v2', ADDR_B),
      );
      expect(updated?.revision).toBe(2);
      expect(updated?.title).toBe('Alpha v2');
      expect(updated?.primaryAddress).toBe(ADDR_B);
      expect(Date.parse(updated!.expiresAt!)).toBe(clock.now.getTime() + DRAFT_TTL_DAYS * DAY_MS);
    });

    it('transitions draft <-> unlisted with 30-day published TTL and prunes expired records cleanly', async () => {
      const clock = { now: new Date('2026-06-01T00:00:00.000Z') };
      const store = createStore(clock);

      const draft = await store.createPage({
        ownerAnonId: 'anon-1',
        spec: sampleSpec('Keep Draft'),
      });
      const published = await store.createPage({
        ownerAnonId: 'anon-1',
        spec: sampleSpec('Publish Me'),
      });

      const live = await store.setPageVisibility(published.id, 'anon-1', 'unlisted');
      expect(live?.visibility).toBe('unlisted');
      expect(live?.publishedAt).toBe(clock.now.toISOString());
      expect(Date.parse(live!.expiresAt!)).toBe(clock.now.getTime() + PUBLISHED_TTL_DAYS * DAY_MS);

      // Published page is readable publicly by slug
      const fetchedPublic = await store.getPublicPageBySlug(live!.slug);
      expect(fetchedPublic?.id).toBe(live!.id);

      // Advance 8 days: draft expired, published page still live (22 days left)
      clock.now = new Date(clock.now.getTime() + 8 * DAY_MS);
      expect(await store.getPageByIdForOwner(draft.id, 'anon-1')).toBeNull();
      expect(await store.getPublicPageBySlug(live!.slug)).not.toBeNull();

      const firstPrune = await store.pruneExpiredAnonymousPages();
      expect(firstPrune.deletedCount).toBe(1);

      // Unpublish reverts back to draft (7d TTL) and immediately hides public slug
      const unpublished = await store.setPageVisibility(published.id, 'anon-1', 'draft');
      expect(unpublished?.visibility).toBe('draft');
      expect(await store.getPublicPageBySlug(live!.slug)).toBeNull();

      // Advance 8 more days and prune
      clock.now = new Date(clock.now.getTime() + 8 * DAY_MS);
      const secondPrune = await store.pruneExpiredAnonymousPages();
      expect(secondPrune.deletedCount).toBe(1);
    });

    it('enforces the 10-page per-owner active cap and retries slug collisions', async () => {
      const clock = { now: new Date('2026-06-01T00:00:00.000Z') };
      const slugSeq = ['dupslug00001', 'dupslug00001', 'unique000002'];
      const store = createStore(clock, slugSeq);

      const first = await store.createPage({ ownerAnonId: 'anon-cap', spec: sampleSpec('P1') });
      const second = await store.createPage({ ownerAnonId: 'anon-cap', spec: sampleSpec('P2') });
      expect(first.slug).toBe('dupslug00001');
      expect(second.slug).toBe('unique000002');

      for (let i = 3; i <= MAX_ANON_ACTIVE_PAGES; i += 1) {
        await store.createPage({ ownerAnonId: 'anon-cap', spec: sampleSpec(`P${i}`) });
      }

      await expect(
        store.createPage({ ownerAnonId: 'anon-cap', spec: sampleSpec('Overflow') }),
      ).rejects.toThrow(PortfolioPageLimitError);

      // Deleting one frees a slot immediately
      const del = await store.deletePage(first.id, 'anon-cap');
      expect(del).toEqual({ deleted: true, slug: first.slug });
      const replacement = await store.createPage({
        ownerAnonId: 'anon-cap',
        spec: sampleSpec('Replacement'),
      });
      expect(replacement.title).toBe('Replacement');
    });

    it('supports soft delete (deletedAt), owner-only includeDeleted & restore, and 7-day physical purge', async () => {
      const clock = { now: new Date('2026-06-01T00:00:00.000Z') };
      const store = createStore(clock);

      const page = await store.createPage({
        ownerAnonId: 'anon-soft',
        spec: sampleSpec('Live Folio'),
      });
      const published = await store.setPageVisibility(page.id, 'anon-soft', 'unlisted');
      expect(published?.visibility).toBe('unlisted');
      expect(await store.getPublicPageBySlug(page.slug)).not.toBeNull();

      // Owner can read by slug as well; non-owner gets null
      expect((await store.getPageBySlugForOwner(page.slug, 'anon-soft'))?.id).toBe(page.id);
      expect(await store.getPageBySlugForOwner(page.slug, 'anon-intruder')).toBeNull();
      expect(await store.getPageBySlugForOwner('BAD_SLUG!', 'anon-soft')).toBeNull();

      // Soft-delete hides from active lists, default owner read (id & slug), and public slug immediately
      const deleted = await store.deletePage(page.id, 'anon-soft');
      expect(deleted).toEqual({ deleted: true, slug: page.slug });
      expect(await store.deletePage(page.id, 'anon-soft')).toEqual({ deleted: false });
      expect(await store.listPagesByOwner('anon-soft')).toEqual([]);
      expect(await store.getPublicPageBySlug(page.slug)).toBeNull();
      expect(await store.getPageByIdForOwner(page.id, 'anon-soft')).toBeNull();
      expect(await store.getPageBySlugForOwner(page.slug, 'anon-soft')).toBeNull();
      expect(
        (await store.getPageBySlugForOwner(page.slug, 'anon-soft', { includeDeleted: true }))?.id,
      ).toBe(page.id);

      // Owner can still read soft-deleted folio with includeDeleted: true; non-owner still gets null
      const softRead = await store.getPageByIdForOwner(page.id, 'anon-soft', {
        includeDeleted: true,
      });
      expect(softRead?.id).toBe(page.id);
      expect(softRead?.deletedAt).toBe(clock.now.toISOString());
      expect(
        await store.getPageByIdForOwner(page.id, 'anon-intruder', { includeDeleted: true }),
      ).toBeNull();
      expect(await store.restorePage(page.id, 'anon-intruder')).toBeNull();

      // Restore brings folio back to active list & restores live public URL
      clock.now = new Date(clock.now.getTime() + 2 * DAY_MS);
      const restored = await store.restorePage(page.id, 'anon-soft');
      expect(restored?.deletedAt).toBeNull();
      expect(restored?.visibility).toBe('unlisted');
      expect((await store.listPagesByOwner('anon-soft')).map((p) => p.id)).toEqual([page.id]);
      expect(await store.getPublicPageBySlug(page.slug)).not.toBeNull();

      // Soft-delete again -> within 6 days NOT purged; past 7 days physically purged by cron
      await store.deletePage(page.id, 'anon-soft');
      clock.now = new Date(clock.now.getTime() + (SOFT_DELETE_RETENTION_DAYS - 1) * DAY_MS);
      expect((await store.pruneExpiredAnonymousPages()).deletedCount).toBe(0);
      expect(
        await store.getPageByIdForOwner(page.id, 'anon-soft', { includeDeleted: true }),
      ).not.toBeNull();

      clock.now = new Date(clock.now.getTime() + 2 * DAY_MS);
      expect((await store.pruneExpiredAnonymousPages()).deletedCount).toBe(1);
      expect(
        await store.getPageByIdForOwner(page.id, 'anon-soft', { includeDeleted: true }),
      ).toBeNull();
    });
  });
}

describe('portfolio page store helpers', () => {
  it('generates 12-char cryptographic lowercase base36 slugs', () => {
    const slugs = new Set<string>();
    for (let i = 0; i < 40; i += 1) {
      const slug = generatePageSlug();
      expect(slug).toMatch(/^[a-z0-9]{12}$/);
      slugs.add(slug);
    }
    expect(slugs.size).toBe(40);
  });

  it('detects Postgres undefined_table (42P01) directly and via cause', () => {
    expect(isMissingRelationError(Object.assign(new Error('fail'), { code: '42P01' }))).toBe(true);
    expect(
      isMissingRelationError(
        new Error('DrizzleQueryError', {
          cause: Object.assign(new Error('relation "portfolio_pages" does not exist'), {
            code: '42P01',
          }),
        }),
      ),
    ).toBe(true);
    expect(isMissingRelationError(new Error('connection timeout'))).toBe(false);
  });
});

runStoreContractSuite('InMemoryPortfolioPageStore', (clock, slugSeq) => {
  let idx = 0;
  return new InMemoryPortfolioPageStore({
    now: () => clock.now,
    generateSlug: slugSeq
      ? () => slugSeq[idx++] ?? generatePageSlug()
      : undefined,
  });
});

runStoreContractSuite('DrizzlePortfolioPageStore', (clock, slugSeq) => {
  const { db } = createMockDrizzleDb();
  let idx = 0;
  return new DrizzlePortfolioPageStore({
    db,
    table: portfolioPages,
    now: () => clock.now,
    generateSlug: slugSeq
      ? () => slugSeq[idx++] ?? generatePageSlug()
      : undefined,
  });
});
