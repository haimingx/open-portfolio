import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const resolveWalletRouteMock = vi.hoisted(() => vi.fn());
const getPortfolioMock = vi.hoisted(() => vi.fn());
const getHistoryMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/wallet-route', () => ({
  resolveWalletRoute: resolveWalletRouteMock,
  withRouteName: <T extends { name: string | null }>(p: T, name: string | null) =>
    name ? { ...p, name } : p,
}));

vi.mock('@/lib/fetch-portfolio', () => ({
  getPortfolio: getPortfolioMock,
}));

vi.mock('@/lib/history', () => ({
  getHistory: getHistoryMock,
}));

import {
  DEFAULT_ANON_COOKIE_NAME,
  createAnonToken,
  parseCookieHeader,
} from '@/lib/agent-core';
import {
  DEFAULT_PAGE_MUTATION_ACTOR_LIMIT,
  DEFAULT_PAGE_PUBLISH_ACTOR_LIMIT,
  resetAgentRateLimitForTesting,
} from '@/lib/agent-rate-limit';
import { resetDbCacheForTesting } from '@/lib/db';
import {
  InMemoryPortfolioPageStore,
  MAX_ANON_ACTIVE_PAGES,
  setPortfolioPageStoreForTesting,
} from '@/lib/portfolio-pages/store';
import type { Portfolio } from '@/lib/types';
import { GET as listPages, POST as createPage } from './route';
import { DELETE as deletePage, GET as getPage, PATCH as patchPage } from './[id]/route';
import { POST as publishPage } from './[id]/publish/route';
import { POST as restorePage } from './[id]/restore/route';

const TEST_SECRET = 'pages-route-test-secret';
const ADDR_A = '0x1111111111111111111111111111111111111111';
const ADDR_B = '0x2222222222222222222222222222222222222222';

let store: InMemoryPortfolioPageStore;

function makePortfolio(address: string): Portfolio {
  return {
    address,
    name: address === ADDR_A ? 'alice.eth' : 'bob.eth',
    total: 5000,
    debt: 0,
    generatedAt: 1_700_000_000_000,
    chains: [
      { id: 'eth', name: 'Ethereum', logoUrl: null, value: 5000, share: 100, firstSeen: Date.UTC(2021, 0, 1) },
    ],
    tokens: [
      { symbol: 'USDC', chain: 'eth', tokenId: '0xusdc', amount: 5000, price: 1, value: 5000, logoUrl: null },
    ],
    positions: [],
    failedChains: [],
  };
}

function withAnonCookie(url: string, anonId: string, init?: RequestInit): Request {
  const token = createAnonToken(anonId, TEST_SECRET);
  const headers = new Headers(init?.headers);
  headers.set('cookie', `${DEFAULT_ANON_COOKIE_NAME}=${encodeURIComponent(token)}`);
  return new Request(url, { ...init, headers });
}

beforeEach(() => {
  vi.stubEnv('AGENT_ANON_SECRET', TEST_SECRET);
  vi.stubEnv('DATABASE_URL', '');
  vi.stubEnv('DATABASE_URL_POOLED', '');
  vi.stubEnv('POSTGRES_URL', '');
  vi.stubEnv('KV_REST_API_URL', '');
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
  resetAgentRateLimitForTesting();
  store = new InMemoryPortfolioPageStore();
  setPortfolioPageStoreForTesting(store);

  resolveWalletRouteMock.mockImplementation(async (raw: string) => {
    const clean = raw.trim().toLowerCase();
    if (clean === 'alice.eth' || clean === ADDR_A) {
      return { address: ADDR_A, name: 'alice.eth', path: 'alice.eth', canonical: true };
    }
    if (clean === 'bob.eth' || clean === ADDR_B) {
      return { address: ADDR_B, name: 'bob.eth', path: 'bob.eth', canonical: true };
    }
    return null;
  });
  getPortfolioMock.mockImplementation(async (addr: string) => makePortfolio(addr));
  getHistoryMock.mockResolvedValue([
    { time: '2026-01-01T00:00:00Z', value: 4500 },
    { time: '2026-01-07T00:00:00Z', value: 5000 },
  ]);
});

afterEach(() => {
  setPortfolioPageStoreForTesting(null);
  resetDbCacheForTesting();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('/api/pages CRUD, security guards, and publish lifecycle', () => {
  it('returns empty list without minting cookies or hitting storage on cookieless GET /api/pages', async () => {
    const listSpy = vi.spyOn(store, 'listPagesByOwner');
    const res = await listPages(new Request('https://example.com/api/pages'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ pages: [] });
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(listSpy).not.toHaveBeenCalled();

    const invalidLimit = await listPages(new Request('https://example.com/api/pages?limit=999'));
    expect(invalidLimit.status).toBe(400);
  });

  it('enforces CSRF same-origin, Content-Type, and 32KB max body size on POST /api/pages', async () => {
    const csrfRes = await createPage(
      new Request('https://example.com/api/pages', {
        method: 'POST',
        headers: {
          origin: 'https://evil.phish',
          'content-type': 'application/json',
        },
        body: JSON.stringify({}),
      }),
    );
    expect(csrfRes.status).toBe(403);

    const ctRes = await createPage(
      new Request('https://example.com/api/pages', {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: 'hello',
      }),
    );
    expect(ctRes.status).toBe(415);

    const bigRes = await createPage(
      new Request('https://example.com/api/pages', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pad: 'x'.repeat(35_000) }),
      }),
    );
    expect(bigRes.status).toBe(413);
  });

  it('creates draft from template + ENS, issues signed anon cookie, supports owner CRUD + preview, and hides from other actors', async () => {
    const createRes = await createPage(
      new Request('https://example.com/api/pages', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          templateId: 'executive-overview',
          wallets: [{ wallet: 'alice.eth', label: 'Primary' }],
          title: 'Alice Overview',
          sourceSessionId: 'sess-alice-origin',
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const setCookie = createRes.headers.get('set-cookie');
    expect(setCookie).toContain(`${DEFAULT_ANON_COOKIE_NAME}=`);
    expect(setCookie).toContain('HttpOnly');

    const rawToken = parseCookieHeader(setCookie!.split(';')[0], DEFAULT_ANON_COOKIE_NAME)!;
    const ownerCookieHeader = `${DEFAULT_ANON_COOKIE_NAME}=${encodeURIComponent(rawToken)}`;

    const createdBody = (await createRes.json()) as {
      page: {
        id: string;
        slug: string;
        sourceSessionId: string | null;
        revision: number;
        visibility: string;
        primaryAddress: string;
      };
    };
    const { id } = createdBody.page;
    expect(createdBody.page.primaryAddress).toBe(ADDR_A);
    expect(createdBody.page.sourceSessionId).toBe('sess-alice-origin');
    expect(createdBody.page.visibility).toBe('draft');
    expect(createdBody.page.revision).toBe(1);

    // GET /api/pages exposes sourceSessionId on every listed summary for Scheme A dual-entry navigation
    const listedRes = await listPages(
      new Request('https://example.com/api/pages', {
        headers: { cookie: ownerCookieHeader },
      }),
    );
    expect(listedRes.status).toBe(200);
    const listedBody = (await listedRes.json()) as {
      pages: Array<{ id: string; sourceSessionId: string | null }>;
    };
    expect(listedBody.pages[0]).toEqual(
      expect.objectContaining({ id, sourceSessionId: 'sess-alice-origin' }),
    );

    const ctx = { params: Promise.resolve({ id }) };

    // Non-owner and cookieless callers receive strict 404
    expect(
      (await getPage(new Request(`https://example.com/api/pages/${id}`), ctx)).status,
    ).toBe(404);
    expect(
      (await getPage(withAnonCookie(`https://example.com/api/pages/${id}`, 'intruder'), ctx)).status,
    ).toBe(404);
    expect(
      (
        await patchPage(
          withAnonCookie(`https://example.com/api/pages/${id}`, 'intruder', {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ops: [{ op: 'set_meta', title: 'Stolen' }] }),
          }),
          ctx,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await deletePage(
          withAnonCookie(`https://example.com/api/pages/${id}`, 'intruder', {
            method: 'DELETE',
          }),
          ctx,
        )
      ).status,
    ).toBe(404);

    // Owner GET with ?includePreview=1 returns resolved live previewData
    const previewRes = await getPage(
      new Request(`https://example.com/api/pages/${id}?includePreview=1`, {
        headers: { cookie: ownerCookieHeader },
      }),
      ctx,
    );
    expect(previewRes.status).toBe(200);
    const previewBody = (await previewRes.json()) as {
      page: { id: string };
      previewData: { masthead: { totalUsd: number } };
    };
    expect(previewBody.page.id).toBe(id);
    expect(previewBody.previewData.masthead.totalUsd).toBe(5000);

    // Owner PATCH with ops resolves ENS wallet & bumps revision
    const patchRes = await patchPage(
      new Request(`https://example.com/api/pages/${id}`, {
        method: 'PATCH',
        headers: {
          cookie: ownerCookieHeader,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          ops: [
            { op: 'set_meta', title: 'Alice + Bob Brief', theme: { palette: 'blend' } },
            { op: 'upsert_wallet', id: 'w2', wallet: 'bob.eth', label: 'Secondary' },
          ],
        }),
      }),
      ctx,
    );
    expect(patchRes.status).toBe(200);
    const patchedBody = (await patchRes.json()) as {
      page: { title: string; revision: number; walletAddresses: string[]; spec: { theme: { palette: string } } };
    };
    expect(patchedBody.page.revision).toBe(2);
    expect(patchedBody.page.title).toBe('Alice + Bob Brief');
    expect(patchedBody.page.walletAddresses).toEqual([ADDR_A, ADDR_B]);
    expect(patchedBody.page.spec.theme.palette).toBe('blend');

    // Owner DELETE soft-deletes: default GET is 404, but owner GET ?includeDeleted=1&includePreview=1 still works
    const delRes = await deletePage(
      new Request(`https://example.com/api/pages/${id}`, {
        method: 'DELETE',
        headers: { cookie: ownerCookieHeader },
      }),
      ctx,
    );
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ deleted: true });

    const afterDel = await getPage(
      new Request(`https://example.com/api/pages/${id}`, {
        headers: { cookie: ownerCookieHeader },
      }),
      ctx,
    );
    expect(afterDel.status).toBe(404);

    // Non-owner cannot read soft-deleted folio even with includeDeleted=1
    const intruderSoftRead = await getPage(
      withAnonCookie(`https://example.com/api/pages/${id}?includeDeleted=1`, 'intruder'),
      ctx,
    );
    expect(intruderSoftRead.status).toBe(404);

    // Owner CAN preview soft-deleted folio for chat history continuity
    const ownerSoftRead = await getPage(
      new Request(`https://example.com/api/pages/${id}?includePreview=1&includeDeleted=1`, {
        headers: { cookie: ownerCookieHeader },
      }),
      ctx,
    );
    expect(ownerSoftRead.status).toBe(200);
    const softBody = (await ownerSoftRead.json()) as {
      page: { id: string; deletedAt: string | null };
      previewData: { masthead: { totalUsd: number } };
    };
    expect(softBody.page.deletedAt).toBeTruthy();
    expect(softBody.previewData.masthead.totalUsd).toBeGreaterThan(0);

    // Non-owner restore is rejected with 404; owner restore succeeds and makes GET return 200 again
    const intruderRestore = await restorePage(
      withAnonCookie(`https://example.com/api/pages/${id}/restore`, 'intruder', {
        method: 'POST',
      }),
      ctx,
    );
    expect(intruderRestore.status).toBe(404);

    const ownerRestore = await restorePage(
      new Request(`https://example.com/api/pages/${id}/restore`, {
        method: 'POST',
        headers: { cookie: ownerCookieHeader },
      }),
      ctx,
    );
    expect(ownerRestore.status).toBe(200);
    const restoredBody = (await ownerRestore.json()) as {
      page: { id: string; deletedAt: string | null };
    };
    expect(restoredBody.page.id).toBe(id);
    expect(restoredBody.page.deletedAt).toBeNull();

    const afterRestore = await getPage(
      new Request(`https://example.com/api/pages/${id}`, {
        headers: { cookie: ownerCookieHeader },
      }),
      ctx,
    );
    expect(afterRestore.status).toBe(200);
  });

  it('rejects publish with 503 when DATABASE_URL is unset and publishes cleanly when configured', async () => {
    const createRes = await createPage(
      withAnonCookie('https://example.com/api/pages', 'anon-pub', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.21' },
        body: JSON.stringify({
          templateId: 'executive-overview',
          wallets: [{ wallet: 'alice.eth' }],
        }),
      }),
    );
    const { page } = (await createRes.json()) as { page: { id: string; slug: string } };
    const ctx = { params: Promise.resolve({ id: page.id }) };

    // Without DATABASE_URL -> 503
    const noDbRes = await publishPage(
      withAnonCookie(`https://example.com/api/pages/${page.id}/publish`, 'anon-pub', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.21' },
        body: JSON.stringify({ visibility: 'unlisted' }),
      }),
      ctx,
    );
    expect(noDbRes.status).toBe(503);
    expect((await noDbRes.json()).error).toMatch(/Postgres/i);

    // With DATABASE_URL configured -> publishes cleanly
    vi.stubEnv('DATABASE_URL', 'postgres://user:pass@localhost:5432/openportfolio');
    const pubRes = await publishPage(
      withAnonCookie(`https://example.com/api/pages/${page.id}/publish`, 'anon-pub', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.21' },
        body: JSON.stringify({ visibility: 'unlisted' }),
      }),
      ctx,
    );
    expect(pubRes.status).toBe(200);
    const pubBody = (await pubRes.json()) as {
      slug: string;
      url: string;
      cardUrl: string;
      visibility: string;
      expiresAt: string;
    };
    expect(pubBody.slug).toBe(page.slug);
    expect(pubBody.url).toBe(`/folio/${page.slug}`);
    expect(pubBody.cardUrl).toBe(`/folio/${page.slug}/card`);
    expect(pubBody.visibility).toBe('unlisted');
    expect(pubBody.expiresAt).toBeTruthy();

    // Publish rate limit: 4 more publishes reach limit of 5/hr, 6th returns 429
    for (let i = 1; i < DEFAULT_PAGE_PUBLISH_ACTOR_LIMIT; i += 1) {
      const ok = await publishPage(
        withAnonCookie(`https://example.com/api/pages/${page.id}/publish`, 'anon-pub', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.21' },
          body: JSON.stringify({ visibility: i % 2 === 0 ? 'unlisted' : 'draft' }),
        }),
        ctx,
      );
      expect(ok.status).toBe(200);
    }

    const limited = await publishPage(
      withAnonCookie(`https://example.com/api/pages/${page.id}/publish`, 'anon-pub', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.21' },
        body: JSON.stringify({ visibility: 'unlisted' }),
      }),
      ctx,
    );
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('enforces the 10-page cap (409) and page mutation rate limit (429)', async () => {
    for (let i = 0; i < MAX_ANON_ACTIVE_PAGES; i += 1) {
      const res = await createPage(
        withAnonCookie('https://example.com/api/pages', 'anon-limit', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.44' },
          body: JSON.stringify({
            templateId: 'executive-overview',
            wallets: [{ wallet: 'alice.eth' }],
            title: `Draft ${i + 1}`,
          }),
        }),
      );
      expect(res.status).toBe(201);
    }

    // 11th page returns 409 storage cap
    const capRes = await createPage(
      withAnonCookie('https://example.com/api/pages', 'anon-limit', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.44' },
        body: JSON.stringify({
          templateId: 'executive-overview',
          wallets: [{ wallet: 'alice.eth' }],
          title: 'Overflow',
        }),
      }),
    );
    expect(capRes.status).toBe(409);

    // Exhaust remaining actor mutation limit (20/min total) -> 21st returns 429
    for (let i = MAX_ANON_ACTIVE_PAGES + 1; i < DEFAULT_PAGE_MUTATION_ACTOR_LIMIT; i += 1) {
      await createPage(
        withAnonCookie('https://example.com/api/pages', 'anon-limit', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.44' },
          body: JSON.stringify({
            templateId: 'executive-overview',
            wallets: [{ wallet: 'alice.eth' }],
          }),
        }),
      );
    }
    const rateLimited = await createPage(
      withAnonCookie('https://example.com/api/pages', 'anon-limit', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.44' },
        body: JSON.stringify({
          templateId: 'executive-overview',
          wallets: [{ wallet: 'alice.eth' }],
        }),
      }),
    );
    expect(rateLimited.status).toBe(429);
  });
});
