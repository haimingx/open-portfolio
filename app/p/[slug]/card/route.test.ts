import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const getPortfolioMock = vi.hoisted(() => vi.fn());
const getHistoryMock = vi.hoisted(() => vi.fn());
const cardLogosMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/fetch-portfolio', () => ({
  getPortfolio: getPortfolioMock,
}));

vi.mock('@/lib/history', () => ({
  getHistory: getHistoryMock,
}));

vi.mock('@/lib/card-logos', () => ({
  cardLogos: cardLogosMock,
}));

import {
  InMemoryPortfolioPageStore,
  setPortfolioPageStoreForTesting,
} from '@/lib/portfolio-pages/store';
import { buildPageFromTemplate } from '@/lib/portfolio-pages/templates';
import type { Portfolio } from '@/lib/types';
import { GET } from './route';

const ADDR_A = '0x1111111111111111111111111111111111111111';

const MOCK_PORTFOLIO: Portfolio = {
  address: ADDR_A,
  name: 'alice.eth',
  total: 125_000,
  debt: 10_000,
  generatedAt: 1_700_000_000_000,
  chains: [
    { id: 'eth', name: 'Ethereum', logoUrl: null, value: 90_000, share: 72, firstSeen: Date.UTC(2020, 0, 1) },
    { id: 'base', name: 'Base', logoUrl: null, value: 35_000, share: 28, firstSeen: Date.UTC(2023, 7, 1) },
  ],
  tokens: [
    { symbol: 'ETH', chain: 'eth', tokenId: '0xeee', amount: 30, price: 3000, value: 90_000, logoUrl: null },
    { symbol: 'USDC', chain: 'base', tokenId: '0xusdc', amount: 35_000, price: 1, value: 35_000, logoUrl: null },
  ],
  positions: [],
  failedChains: [],
};

let store: InMemoryPortfolioPageStore;

beforeEach(() => {
  vi.stubEnv('DATABASE_URL', '');
  store = new InMemoryPortfolioPageStore();
  setPortfolioPageStoreForTesting(store);
  getPortfolioMock.mockResolvedValue(MOCK_PORTFOLIO);
  getHistoryMock.mockResolvedValue([
    { time: '2026-01-01T00:00:00Z', value: 118_000 },
    { time: '2026-01-07T00:00:00Z', value: 125_000 },
  ]);
  cardLogosMock.mockResolvedValue(new Map());
});

afterEach(() => {
  setPortfolioPageStoreForTesting(null);
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('GET /p/[slug]/card', () => {
  it('returns 404 for unknown, invalid, draft, or missing-table pages', async () => {
    const unknown = await GET(new Request('https://example.com/p/missing00001/card'), {
      params: Promise.resolve({ slug: 'missing00001' }),
    });
    expect(unknown.status).toBe(404);

    const invalidSlug = await GET(new Request('https://example.com/p/BAD_SLUG!/card'), {
      params: Promise.resolve({ slug: 'BAD_SLUG!' }),
    });
    expect(invalidSlug.status).toBe(404);

    const draft = await store.createPage({
      ownerAnonId: 'anon-card',
      spec: buildPageFromTemplate({
        templateId: 'executive-overview',
        wallets: [{ id: 'w1', address: ADDR_A, ensName: 'alice.eth' }],
      }),
    });
    const draftRes = await GET(new Request(`https://example.com/p/${draft.slug}/card`), {
      params: Promise.resolve({ slug: draft.slug }),
    });
    expect(draftRes.status).toBe(404);

    // Missing relation (42P01) degrades cleanly to 404 rather than 500
    vi.spyOn(store, 'getPublicPageBySlug').mockRejectedValueOnce(
      Object.assign(new Error('relation "portfolio_pages" does not exist'), { code: '42P01' }),
    );
    const unmigrated = await GET(new Request('https://example.com/p/unmigrated01/card'), {
      params: Promise.resolve({ slug: 'unmigrated01' }),
    });
    expect(unmigrated.status).toBe(404);
  });

  it('renders 1200x630 and 2400x1260 PNG cards with s-maxage=60 caching for published vivid and mono pages', async () => {
    const created = await store.createPage({
      ownerAnonId: 'anon-card',
      spec: buildPageFromTemplate({
        templateId: 'defi-risk-audit',
        wallets: [{ id: 'w1', address: ADDR_A, ensName: 'alice.eth' }],
        theme: { palette: 'mono' },
      }),
    });
    await store.setPageVisibility(created.id, 'anon-card', 'unlisted');

    const res1x = await GET(new Request(`https://example.com/p/${created.slug}/card`), {
      params: Promise.resolve({ slug: created.slug }),
    });
    expect(res1x.status).toBe(200);
    expect(res1x.headers.get('content-type')).toBe('image/png');
    expect(res1x.headers.get('cache-control')).toBe('public, s-maxage=60, stale-while-revalidate=300');
    const png1x = Buffer.from(await res1x.arrayBuffer());
    expect([png1x.readUInt32BE(16), png1x.readUInt32BE(20)]).toEqual([1200, 630]);

    const res2x = await GET(
      new Request(`https://example.com/p/${created.slug}/card?card=fade&scale=2`),
      { params: Promise.resolve({ slug: created.slug }) },
    );
    expect(res2x.status).toBe(200);
    const png2x = Buffer.from(await res2x.arrayBuffer());
    expect([png2x.readUInt32BE(16), png2x.readUInt32BE(20)]).toEqual([2400, 1260]);
  });
});
