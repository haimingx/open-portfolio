import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const getPortfolioMock = vi.hoisted(() => vi.fn());
const getHistoryMock = vi.hoisted(() => vi.fn());
const cardLogosMock = vi.hoisted(() => vi.fn());
const fetchLiveTokenPriceMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/fetch-portfolio', () => ({
  getPortfolio: getPortfolioMock,
}));

vi.mock('@/lib/history', () => ({
  getHistory: getHistoryMock,
}));

vi.mock('@/lib/card-logos', () => ({
  cardLogos: cardLogosMock,
}));

vi.mock('@/lib/portfolio-agent/tools/server/token-price', () => ({
  fetchLiveTokenPrice: fetchLiveTokenPriceMock,
}));

vi.mock('@/lib/reference', () => ({
  getChains: vi.fn(async () => []),
  getTokenCatalog: vi.fn(async () => ({ meta: {}, logos: {} })),
}));

import { PageSpecV1Schema } from '@/lib/portfolio-pages/spec';
import {
  InMemoryPortfolioPageStore,
  setPortfolioPageStoreForTesting,
} from '@/lib/portfolio-pages/store';
import { buildPageFromTemplate } from '@/lib/portfolio-pages/templates';
import type { Portfolio } from '@/lib/types';
import { GET } from './route';

const ADDR_A = '0x1111111111111111111111111111111111111111';
const ADDR_B = '0x2222222222222222222222222222222222222222';

function makePortfolio(address: string): Portfolio {
  const isFirst = address === ADDR_A;
  return {
    address,
    name: isFirst ? 'alice.eth' : 'bob.eth',
    total: isFirst ? 125_000 : 48_500,
    debt: isFirst ? 10_000 : 0,
    generatedAt: 1_700_000_000_000,
    chains: [
      {
        id: 'eth',
        name: 'Ethereum',
        logoUrl: null,
        value: isFirst ? 90_000 : 30_000,
        share: isFirst ? 72 : 61.9,
        firstSeen: Date.UTC(2020, 0, 1),
      },
      {
        id: 'base',
        name: 'Base',
        logoUrl: null,
        value: isFirst ? 35_000 : 18_500,
        share: isFirst ? 28 : 38.1,
        firstSeen: Date.UTC(2023, 7, 1),
      },
    ],
    tokens: [
      {
        symbol: 'ETH',
        chain: 'eth',
        tokenId: '0xeee',
        amount: isFirst ? 30 : 10,
        price: 3000,
        value: isFirst ? 90_000 : 30_000,
        logoUrl: null,
      },
      {
        symbol: 'USDC',
        chain: 'base',
        tokenId: '0xusdc',
        amount: isFirst ? 35_000 : 18_500,
        price: 1,
        value: isFirst ? 35_000 : 18_500,
        logoUrl: null,
      },
    ],
    positions: [],
    failedChains: [],
  };
}

let store: InMemoryPortfolioPageStore;

beforeEach(() => {
  vi.stubEnv('DATABASE_URL', '');
  store = new InMemoryPortfolioPageStore();
  setPortfolioPageStoreForTesting(store);
  getPortfolioMock.mockImplementation(async (addr: string) => makePortfolio(addr));
  getHistoryMock.mockResolvedValue([
    { time: '2026-01-01T00:00:00Z', value: 118_000 },
    { time: '2026-01-07T00:00:00Z', value: 125_000 },
  ]);
  cardLogosMock.mockResolvedValue(new Map());
  fetchLiveTokenPriceMock.mockResolvedValue({
    ok: true,
    payload: {
      symbol: 'ETH',
      name: 'Ethereum',
      logoUrl: null,
      source: 'cex',
      chain: null,
      chainName: null,
      tokenId: null,
      priceUsd: 3240,
      price24hAgoUsd: 3110,
      change24hUsd: 130,
      change24hPct: 4.18,
      updatedAt: '2027-01-02T00:00:00Z',
      history7d: { highUsd: 3300, lowUsd: 3000, volume24h: null, points: [] },
    },
  });
});

afterEach(() => {
  setPortfolioPageStoreForTesting(null);
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('GET /folio/[slug]/card', () => {
  it('returns 404 for unknown, invalid, draft, or missing-table folios', async () => {
    const unknown = await GET(new Request('https://example.com/folio/missing00001/card'), {
      params: Promise.resolve({ slug: 'missing00001' }),
    });
    expect(unknown.status).toBe(404);

    const invalidSlug = await GET(new Request('https://example.com/folio/BAD_SLUG!/card'), {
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
    const draftRes = await GET(new Request(`https://example.com/folio/${draft.slug}/card`), {
      params: Promise.resolve({ slug: draft.slug }),
    });
    expect(draftRes.status).toBe(404);

    // Missing relation (42P01) degrades cleanly to 404 rather than 500
    vi.spyOn(store, 'getPublicPageBySlug').mockRejectedValueOnce(
      Object.assign(new Error('relation "portfolio_pages" does not exist'), { code: '42P01' }),
    );
    const unmigrated = await GET(new Request('https://example.com/folio/unmigrated01/card'), {
      params: Promise.resolve({ slug: 'unmigrated01' }),
    });
    expect(unmigrated.status).toBe(404);
  });

  it('renders host ShareCard (1x and 2x) for single and combined multi-wallet folios across Vivid/Soft/Fade/Blend', async () => {
    const created = await store.createPage({
      ownerAnonId: 'anon-card',
      spec: buildPageFromTemplate({
        templateId: 'multi-wallet-treasury',
        wallets: [
          { id: 'w1', address: ADDR_A, ensName: 'alice.eth', label: 'Core' },
          { id: 'w2', address: ADDR_B, ensName: 'bob.eth', label: 'Vault' },
        ],
        title: 'Treasury Combined',
        theme: { palette: 'vivid' },
      }),
    });
    await store.setPageVisibility(created.id, 'anon-card', 'unlisted');

    const res1x = await GET(new Request(`https://example.com/folio/${created.slug}/card`), {
      params: Promise.resolve({ slug: created.slug }),
    });
    expect(res1x.status).toBe(200);
    expect(res1x.headers.get('content-type')).toBe('image/png');
    expect(res1x.headers.get('cache-control')).toBe(
      'public, s-maxage=60, stale-while-revalidate=300',
    );
    const png1x = Buffer.from(await res1x.arrayBuffer());
    expect([png1x.readUInt32BE(16), png1x.readUInt32BE(20)]).toEqual([1200, 630]);

    const res2x = await GET(
      new Request(`https://example.com/folio/${created.slug}/card?card=fade&scale=2`),
      { params: Promise.resolve({ slug: created.slug }) },
    );
    expect(res2x.status).toBe(200);
    const png2x = Buffer.from(await res2x.arrayBuffer());
    expect([png2x.readUInt32BE(16), png2x.readUInt32BE(20)]).toEqual([2400, 1260]);
  });

  it('renders host mirrored CompareCard for 2-wallet compare folios', async () => {
    const compare = await store.createPage({
      ownerAnonId: 'anon-card',
      spec: buildPageFromTemplate({
        templateId: 'head-to-head-brief',
        wallets: [
          { id: 'w1', address: ADDR_A, ensName: 'alice.eth' },
          { id: 'w2', address: ADDR_B, ensName: 'bob.eth' },
        ],
        theme: { palette: 'soft' },
      }),
    });
    await store.setPageVisibility(compare.id, 'anon-card', 'unlisted');

    const res = await GET(
      new Request(`https://example.com/folio/${compare.slug}/card?card=blend`),
      { params: Promise.resolve({ slug: compare.slug }) },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    const png = Buffer.from(await res.arrayBuffer());
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  });

  it('deduplicates address-like titles and labels on raw 0x single and compare OG cards', async () => {
    getPortfolioMock.mockImplementation(async (addr: string) => ({
      ...makePortfolio(addr),
      name: null,
    }));

    const rawSingle = await store.createPage({
      ownerAnonId: 'anon-card',
      spec: buildPageFromTemplate({
        templateId: 'executive-overview',
        wallets: [{ id: 'w1', address: ADDR_A, label: '0x1111...1111' }],
        title: '0x1111...1111',
      }),
    });
    await store.setPageVisibility(rawSingle.id, 'anon-card', 'unlisted');

    const singleRes = await GET(
      new Request(`https://example.com/folio/${rawSingle.slug}/card`),
      { params: Promise.resolve({ slug: rawSingle.slug }) },
    );
    expect(singleRes.status).toBe(200);
    const singlePng = Buffer.from(await singleRes.arrayBuffer());
    expect([singlePng.readUInt32BE(16), singlePng.readUInt32BE(20)]).toEqual([1200, 630]);

    const rawCompare = await store.createPage({
      ownerAnonId: 'anon-card',
      spec: buildPageFromTemplate({
        templateId: 'head-to-head-brief',
        wallets: [
          { id: 'w1', address: ADDR_A, label: '0x1111...1111' },
          { id: 'w2', address: ADDR_B, label: '0x2222…2222' },
        ],
      }),
    });
    await store.setPageVisibility(rawCompare.id, 'anon-card', 'unlisted');

    const compareRes = await GET(
      new Request(`https://example.com/folio/${rawCompare.slug}/card`),
      { params: Promise.resolve({ slug: rawCompare.slug }) },
    );
    expect(compareRes.status).toBe(200);
    const comparePng = Buffer.from(await compareRes.arrayBuffer());
    expect([comparePng.readUInt32BE(16), comparePng.readUInt32BE(20)]).toEqual([1200, 630]);
  });

  it('renders 1200x630 Strata OG cards with 0 getPortfolio calls for Mode A Market Folios and Mode C Templates, and respects ?address= lens', async () => {
    const market = await store.createPage({
      ownerAnonId: 'anon-card',
      spec: PageSpecV1Schema.parse({
        schemaVersion: 1,
        title: 'ETH Spot Monitor',
        wallets: [],
        theme: { palette: 'vivid', colorMode: 'auto' },
        blocks: [
          { id: 'eth', type: 'token-chart', symbol: 'ETH' },
          { id: 'bench', type: 'market-benchmark', symbols: ['ETH', 'BTC'], includeTrend: false },
        ],
      }),
    });
    await store.setPageVisibility(market.id, 'anon-card', 'unlisted');

    getPortfolioMock.mockClear();
    const marketRes = await GET(
      new Request(`https://example.com/folio/${market.slug}/card?token=SOL`),
      { params: Promise.resolve({ slug: market.slug }) },
    );
    expect(marketRes.status).toBe(200);
    expect(marketRes.headers.get('content-type')).toBe('image/png');
    expect(getPortfolioMock).not.toHaveBeenCalled();
    const marketPng = Buffer.from(await marketRes.arrayBuffer());
    expect([marketPng.readUInt32BE(16), marketPng.readUInt32BE(20)]).toEqual([1200, 630]);

    const template = await store.createPage({
      ownerAnonId: 'anon-card',
      spec: PageSpecV1Schema.parse({
        schemaVersion: 1,
        title: 'DeFi Risk Template',
        wallets: [],
        theme: { palette: 'fade', colorMode: 'auto' },
        blocks: [{ id: 'kpis', type: 'kpi-strip', walletId: 'all', metrics: ['total_net_worth', 'total_debt'] }],
      }),
    });
    await store.setPageVisibility(template.id, 'anon-card', 'unlisted');

    // Empty template -> 0 getPortfolio calls
    getPortfolioMock.mockClear();
    const tplRes = await GET(
      new Request(`https://example.com/folio/${template.slug}/card`),
      { params: Promise.resolve({ slug: template.slug }) },
    );
    expect(tplRes.status).toBe(200);
    expect(getPortfolioMock).not.toHaveBeenCalled();
    const tplPng = Buffer.from(await tplRes.arrayBuffer());
    expect([tplPng.readUInt32BE(16), tplPng.readUInt32BE(20)]).toEqual([1200, 630]);

    // Template with ?address=ADDR_B -> resolves live portfolio for ADDR_B!
    getPortfolioMock.mockClear();
    const lensRes = await GET(
      new Request(`https://example.com/folio/${template.slug}/card?address=${ADDR_B}`),
      { params: Promise.resolve({ slug: template.slug }) },
    );
    expect(lensRes.status).toBe(200);
    expect(getPortfolioMock).toHaveBeenCalledWith(ADDR_B);
    const lensPng = Buffer.from(await lensRes.arrayBuffer());
    expect([lensPng.readUInt32BE(16), lensPng.readUInt32BE(20)]).toEqual([1200, 630]);
  });
});
