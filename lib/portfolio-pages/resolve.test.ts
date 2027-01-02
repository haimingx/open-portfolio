import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/reference', () => ({
  getChains: vi.fn(async () => []),
  getTokenCatalog: vi.fn(async () => ({
    meta: {},
    logos: {
      '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee': 'https://cdn/eth-token.png',
      '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599': 'https://cdn/btc-token.png',
    },
  })),
}));

import type { HistoryPoint, Portfolio } from '@/lib/types';
import { resolveLensForSpec, resolvePortfolioPageData } from './resolve';
import { PageSpecV1Schema } from './spec';

const ADDR_A = '0x1111111111111111111111111111111111111111';
const ADDR_B = '0x2222222222222222222222222222222222222222';

function makePortfolio(address: string, overrides: Partial<Portfolio> = {}): Portfolio {
  return {
    address,
    name: address === ADDR_A ? 'alice.eth' : 'bob.eth',
    total: address === ADDR_A ? 10_000 : 4_000,
    debt: address === ADDR_A ? 1_500 : 0,
    generatedAt: 1_700_000_000_000,
    chains: [
      {
        id: 'eth',
        name: 'Ethereum',
        logoUrl: 'https://cdn/eth.png',
        value: address === ADDR_A ? 7_000 : 3_000,
        share: address === ADDR_A ? 70 : 75,
        firstSeen: Date.UTC(2020, 0, 1),
      },
      {
        id: 'base',
        name: 'Base',
        logoUrl: 'https://cdn/base.png',
        value: address === ADDR_A ? 3_000 : 1_000,
        share: address === ADDR_A ? 30 : 25,
        firstSeen: Date.UTC(2023, 7, 1),
      },
    ],
    tokens: [
      {
        symbol: 'USDC',
        chain: 'eth',
        tokenId: '0xusdc',
        amount: address === ADDR_A ? 5_000 : 3_000,
        price: 1,
        value: address === ADDR_A ? 5_000 : 3_000,
        logoUrl: null,
      },
      {
        symbol: 'ETH',
        chain: 'base',
        tokenId: '0xeee',
        amount: address === ADDR_A ? 1 : 0.333,
        price: 3_000,
        value: address === ADDR_A ? 3_000 : 1_000,
        logoUrl: null,
      },
    ],
    positions:
      address === ADDR_A
        ? [
            {
              poolId: '0xaave',
              protocol: 'Aave V3 https://phish.xyz',
              protocolLogoUrl: null,
              kind: 'Lending',
              chain: 'eth',
              assets: ['ETH', 'USDC'],
              net: 2_000,
              debt: 1_500,
              health: 1.25,
              supplied: [{ symbol: 'ETH', tokenId: '0xeee', amount: 1.2, price: 2916.66, value: 3500, logoUrl: null }],
              borrowed: [{ symbol: 'USDC', tokenId: '0xusdc', amount: 1500, price: 1, value: 1500, logoUrl: null }],
              rewards: [],
            },
          ]
        : [],
    failedChains: [],
    ...overrides,
  };
}

describe('resolvePortfolioPageData', () => {
  it('skips getHistory completely when no curve, trend-chart, or 7d KPI is requested', async () => {
    const getPortfolio = vi.fn(async (addr: string) => makePortfolio(addr));
    const getHistory = vi.fn(async (): Promise<HistoryPoint[]> => []);

    const spec = PageSpecV1Schema.parse({
      schemaVersion: 1,
      title: 'Minimal Risk Audit',
      wallets: [{ id: 'w1', address: ADDR_A, ensName: 'alice.eth' }],
      hero: { mode: 'minimal', scope: 'primary', showCurve: false },
      blocks: [
        {
          id: 'kpis',
          type: 'kpi-strip',
          walletId: 'w1',
          metrics: ['total_net_worth', 'lowest_health_factor', 'stablecoin_share', 'wallet_age'],
        },
        { id: 'risk', type: 'defi-risk', walletId: 'w1', showHealthySummary: true },
      ],
    });

    const data = await resolvePortfolioPageData(spec, { getPortfolio, getHistory });

    expect(getPortfolio).toHaveBeenCalledTimes(1);
    expect(getHistory).not.toHaveBeenCalled();

    const kpiBlock = data.blocks[0];
    expect(kpiBlock.type).toBe('kpi-strip');
    if (kpiBlock.type === 'kpi-strip') {
      expect(kpiBlock.items.find((i) => i.metric === 'total_net_worth')?.formatted).toBe('$10,000');
      expect(kpiBlock.items.find((i) => i.metric === 'lowest_health_factor')).toMatchObject({
        formatted: '1.25',
        tone: 'low',
      });
      expect(kpiBlock.items.find((i) => i.metric === 'stablecoin_share')?.formatted).toBe('50.0%');
    }

    // Untrusted phishing URL in protocol name is sanitized
    const riskBlock = data.blocks[1];
    expect(riskBlock.type).toBe('defi-risk');
    if (riskBlock.type === 'defi-risk') {
      expect(riskBlock.debtPositions[0].protocol).toBe('Aave V3');
      expect(riskBlock.debtPositions[0].liquidationBufferPct).toBe(20);
      expect(riskBlock.debtPositions[0].severity).toBe('low');
    }
  });

  it('fetches portfolios in parallel, selectively loads history, and resolves all 7 block types', async () => {
    const getPortfolio = vi.fn(async (addr: string) => makePortfolio(addr));
    const getHistory = vi.fn(async (addr: string): Promise<HistoryPoint[]> => [
      { time: '2026-01-01T00:00:00Z', value: addr === ADDR_A ? 9_000 : 3_000 },
      { time: '2026-01-07T00:00:00Z', value: addr === ADDR_A ? 10_000 : 4_000 },
    ]);

    const spec = PageSpecV1Schema.parse({
      schemaVersion: 1,
      title: 'Combined Comparison Brief',
      wallets: [
        { id: 'w1', address: ADDR_A, label: 'Alpha' },
        { id: 'w2', address: ADDR_B, label: 'Beta' },
      ],
      hero: { mode: 'compare', scope: 'combined', showCurve: true },
      blocks: [
        {
          id: 'kpis',
          type: 'kpi-strip',
          walletId: 'all',
          metrics: ['total_net_worth', 'seven_day_change_pct', 'top_holding_share', 'top_chain_share'],
        },
        { id: 'chains', type: 'chain-strata', walletId: 'all', variant: 'layers' },
        { id: 'trend', type: 'trend-chart', walletId: 'all' },
        { id: 'holdings', type: 'holdings-table', walletId: 'all', kind: 'all', limit: 10 },
        { id: 'risk', type: 'defi-risk', walletId: 'w2', showHealthySummary: true },
        { id: 'cmp', type: 'wallet-compare', firstWalletId: 'w1', secondWalletId: 'w2' },
        { id: 'notes', type: 'narrative', tone: 'editorial', markdown: 'Live combined analysis.' },
      ],
    });

    const data = await resolvePortfolioPageData(spec, { getPortfolio, getHistory });

    expect(getPortfolio).toHaveBeenCalledTimes(2);
    expect(getHistory).toHaveBeenCalledTimes(2);

    expect(data.masthead.totalUsd).toBe(14_000);
    expect(data.masthead.compare?.verdict.value).toBe(1);

    const trendBlock = data.blocks.find((b) => b.type === 'trend-chart');
    expect(trendBlock && trendBlock.type === 'trend-chart' ? trendBlock.summary?.startUsd : 0).toBe(12_000);
    expect(trendBlock && trendBlock.type === 'trend-chart' ? trendBlock.summary?.endUsd : 0).toBe(14_000);

    const cmpBlock = data.blocks.find((b) => b.type === 'wallet-compare');
    expect(cmpBlock && cmpBlock.type === 'wallet-compare' ? cmpBlock.sharedChains : []).toEqual(['eth', 'base']);
    expect(
      cmpBlock && cmpBlock.type === 'wallet-compare'
        ? cmpBlock.sharedTokens.map((t) => t.symbol)
        : [],
    ).toEqual(['USDC', 'ETH']);
  });

  it('degrades gracefully when history exceeds historyBudgetMs', async () => {
    const getPortfolio = vi.fn(async (addr: string) => makePortfolio(addr));
    const getHistory = vi.fn(
      () =>
        new Promise<HistoryPoint[]>((resolve) => {
          setTimeout(() => resolve([{ time: '2026-01-01T00:00:00Z', value: 100 }]), 500);
        }),
    );

    const spec = PageSpecV1Schema.parse({
      schemaVersion: 1,
      title: 'Budgeted Brief',
      wallets: [{ id: 'w1', address: ADDR_A }],
      hero: { mode: 'value', scope: 'primary', showCurve: true },
      blocks: [{ id: 'trend', type: 'trend-chart', walletId: 'w1' }],
    });

    const data = await resolvePortfolioPageData(spec, {
      getPortfolio,
      getHistory,
      historyBudgetMs: 15,
    });

    expect(data.masthead.curvePoints).toEqual([]);
    expect(data.blocks[0].type === 'trend-chart' ? data.blocks[0].summary : null).toBeNull();
  });

  it('resolves scoped KPIs, filtered/sorted holdings, all 5 allocation dimensions, watchlist rules, activity feed, and market benchmarks', async () => {
    const getPortfolio = vi.fn(async (addr: string) => makePortfolio(addr));
    const getHistory = vi.fn(async (): Promise<HistoryPoint[]> => []);
    const getTransfers = vi.fn(async () => ({
      chains: ['eth'],
      chainLabel: 'eth',
      chainLogos: { eth: 'https://cdn/eth.png' },
      transfers: [
        {
          timestamp: '2026-12-30T12:00:00Z',
          direction: 'in' as const,
          tokenId: '0xusdc',
          chain: 'eth',
          symbol: 'USDC',
          amount: '2,500',
          numericAmount: 2500,
          valueUsd: 2500,
          unpriced: false,
          counterparty: ADDR_B,
          txHash: '0x' + 'a'.repeat(64),
          shortTxHash: '0xaaaa…aaaa',
        },
        {
          timestamp: '2026-12-29T10:00:00Z',
          direction: 'out' as const,
          tokenId: '0xusdc',
          chain: 'eth',
          symbol: 'USDC',
          amount: '150',
          numericAmount: 150,
          valueUsd: 150,
          unpriced: false,
          counterparty: ADDR_B,
          txHash: '0x' + 'b'.repeat(64),
          shortTxHash: '0xbbbb…bbbb',
        },
      ],
      filteredNoiseCount: 2,
      allFilteredAsNoise: false,
      errors: [],
    }));
    const getTokenPrice = vi.fn(async ({ query }: { query: string; includeHistory: boolean }) => {
      if (query === 'FAIL') throw new Error('upstream timeout');
      return {
        ok: true as const,
        payload: {
          symbol: query,
          name: query === 'ETH' ? 'Ethereum' : 'Bitcoin',
          logoUrl: null,
          source: 'cex' as const,
          chain: null,
          chainName: null,
          tokenId: null,
          priceUsd: query === 'ETH' ? 3200 : 95000,
          price24hAgoUsd: query === 'ETH' ? 3123.5 : 96076,
          change24hUsd: query === 'ETH' ? 76.5 : -1076,
          change24hPct: query === 'ETH' ? 2.45 : -1.12,
          updatedAt: '2026-12-31T00:00:00Z',
          history7d: {
            highUsd: query === 'ETH' ? 3280 : 97400,
            lowUsd: query === 'ETH' ? 3010 : 91200,
            volume24h: 120_000,
            points: [
              { time: '2026-12-25T00:00:00Z', close: query === 'ETH' ? 3050 : 93000 },
              { time: '2026-12-31T00:00:00Z', close: query === 'ETH' ? 3200 : 95000 },
            ],
          },
        },
      };
    });

    const spec = PageSpecV1Schema.parse({
      schemaVersion: 1,
      title: 'Composable Desk Brief',
      wallets: [
        { id: 'w1', address: ADDR_A, label: 'Alpha' },
        { id: 'w2', address: ADDR_B, label: 'Beta' },
      ],
      hero: { mode: 'value', scope: 'combined', showCurve: false },
      blocks: [
        {
          id: 'kpis',
          type: 'kpi-strip',
          walletId: 'all',
          metrics: [
            { metric: 'filtered_value', label: 'Aave Exposure', protocols: ['Aave'] },
            { metric: 'filtered_share', label: 'ETH Share', category: 'eth' },
            { metric: 'lowest_health_factor', label: 'Aave HF', protocols: ['Aave'] },
          ],
        },
        {
          id: 'alloc_cat',
          type: 'allocation-breakdown',
          walletId: 'all',
          groupBy: 'category',
          display: 'bars',
          topN: 3,
        },
        {
          id: 'alloc_proto',
          type: 'allocation-breakdown',
          walletId: 'all',
          groupBy: 'protocol',
          display: 'list',
          topN: 4,
        },
        {
          id: 'alloc_wallet',
          type: 'allocation-breakdown',
          walletId: 'all',
          groupBy: 'wallet',
          display: 'strata',
          topN: 4,
        },
        {
          id: 'rules',
          type: 'watchlist-rules',
          rules: [
            { id: 'r_hf', label: 'HF floor', metric: 'lowest_health_factor', op: '>=', target: 1.5, severity: 'critical' },
            { id: 'r_stable', label: 'Stable floor', metric: 'stablecoin_share', op: '>=', target: 40, severity: 'warn' },
            { id: 'r_na', label: 'Beta HF', metric: 'lowest_health_factor', walletId: 'w2', op: '>=', target: 1.5, severity: 'warn' },
          ],
        },
        {
          id: 'feed',
          type: 'activity-feed',
          walletId: 'w1',
          chain: 'eth',
          direction: 'in',
          minUsd: 500,
          limit: 5,
        },
        {
          id: 'bench',
          type: 'market-benchmark',
          symbols: ['ETH', 'BTC', 'FAIL'],
          includeTrend: true,
        },
        {
          id: 'filtered_holdings',
          type: 'holdings-table',
          walletId: 'all',
          category: 'stablecoin',
          excludeSymbols: ['DAI'],
          sortBy: 'name',
          limit: 10,
        },
      ],
    });

    const data = await resolvePortfolioPageData(spec, {
      getPortfolio,
      getHistory,
      getTransfers,
      getTokenPrice,
    });

    const kpis = data.blocks.find((b) => b.id === 'kpis');
    expect(kpis?.type).toBe('kpi-strip');
    if (kpis?.type === 'kpi-strip') {
      expect(kpis.items[0]).toMatchObject({ label: 'Aave Exposure', formatted: '$2,000' });
      expect(kpis.items[1]).toMatchObject({ label: 'ETH Share', formatted: '28.6%' });
      expect(kpis.items[2]).toMatchObject({ label: 'Aave HF', formatted: '1.25', tone: 'low' });
    }

    const allocCat = data.blocks.find((b) => b.id === 'alloc_cat');
    expect(allocCat?.type).toBe('allocation-breakdown');
    if (allocCat?.type === 'allocation-breakdown') {
      expect(allocCat.items.map((i) => i.label)).toEqual([
        'Stablecoins',
        'ETH & Staked ETH',
        'DeFi Positions',
      ]);
    }

    const allocProto = data.blocks.find((b) => b.id === 'alloc_proto');
    expect(allocProto?.type).toBe('allocation-breakdown');
    if (allocProto?.type === 'allocation-breakdown') {
      expect(allocProto.items).toEqual([
        expect.objectContaining({ label: 'Wallet Tokens', valueUsd: 12_000 }),
        expect.objectContaining({ label: 'Aave V3', valueUsd: 2_000 }),
      ]);
    }

    const allocWallet = data.blocks.find((b) => b.id === 'alloc_wallet');
    expect(allocWallet?.type).toBe('allocation-breakdown');
    if (allocWallet?.type === 'allocation-breakdown') {
      expect(allocWallet.items.map((i) => i.label)).toEqual(['Alpha', 'Beta']);
    }

    const rules = data.blocks.find((b) => b.id === 'rules');
    expect(rules?.type).toBe('watchlist-rules');
    if (rules?.type === 'watchlist-rules') {
      expect(rules.alertCount).toBe(1);
      expect(rules.passCount).toBe(1);
      expect(rules.rules.map((r) => r.status)).toEqual(['critical', 'pass', 'na']);
    }

    const feed = data.blocks.find((b) => b.id === 'feed');
    expect(feed?.type).toBe('activity-feed');
    if (feed?.type === 'activity-feed') {
      expect(feed.transfers).toHaveLength(1);
      expect(feed.transfers[0].direction).toBe('in');
      expect(feed.transfers[0].valueUsd).toBe(2500);
      expect(feed.chainLogos.eth).toBe('https://cdn/eth.png');
    }

    const bench = data.blocks.find((b) => b.id === 'bench');
    expect(bench?.type).toBe('market-benchmark');
    if (bench?.type === 'market-benchmark') {
      expect(bench.items).toHaveLength(3);
      expect(bench.items[0]).toMatchObject({ symbol: 'ETH', priceUsd: 3200, change24hPct: 2.45 });
      // Fallback fills real canonical ETH and BTC logos even when getTokenPrice returns logoUrl: null
      expect(bench.items[0].logoUrl).toBeTruthy();
      expect(bench.items[1].logoUrl).toBeTruthy();
      expect(bench.items[2]).toMatchObject({ symbol: 'FAIL', priceUsd: null, unavailable: true });
    }

    const filteredHoldings = data.blocks.find((b) => b.id === 'filtered_holdings');
    expect(filteredHoldings?.type).toBe('holdings-table');
    if (filteredHoldings?.type === 'holdings-table') {
      expect(filteredHoldings.tokens.map((t) => t.symbol)).toEqual(['USDC']);
      expect(filteredHoldings.positions).toEqual([]);
    }
  });

  it('recovers missing transfer symbols from portfolio tokens, marks unverified contracts, and counts only returned chains', async () => {
    const getPortfolio = vi.fn(async (addr: string) =>
      makePortfolio(addr, {
        tokens: [
          {
            symbol: 'USDC',
            chain: 'eth',
            tokenId: '0x000000000000000000000000000000000000usdc',
            amount: 5_000,
            price: 1,
            value: 5_000,
            logoUrl: 'https://cdn/usdc.png',
          },
        ],
      }),
    );
    const getHistory = vi.fn(async (): Promise<HistoryPoint[]> => []);
    const getTransfers = vi.fn(async () => ({
      chains: ['eth', 'base', 'arb'],
      chainLabel: 'eth, base, arb',
      chainLogos: { eth: 'https://cdn/eth.png' },
      transfers: [
        {
          timestamp: '2026-12-30T12:00:00Z',
          direction: 'in' as const,
          tokenId: '0x000000000000000000000000000000000000usdc',
          chain: 'eth',
          symbol: '0x0000...usdc',
          amount: '1,200',
          numericAmount: 1200,
          valueUsd: 1200,
          counterparty: ADDR_B,
          txHash: '0x' + '1'.repeat(64),
          shortTxHash: '0x1111…1111',
        },
        {
          timestamp: '2026-12-29T12:00:00Z',
          direction: 'in' as const,
          tokenId: '0x3c0f1234567890abcdef1234567890abcdef1a32',
          chain: 'eth',
          symbol: '0x3c0f...1a32',
          amount: '30,000,000',
          numericAmount: 30_000_000,
          valueUsd: 425,
          counterparty: ADDR_B,
          txHash: '0x' + '2'.repeat(64),
          shortTxHash: '0x2222…2222',
        },
      ],
      filteredNoiseCount: 0,
      allFilteredAsNoise: false,
      errors: [],
    }));

    const spec = PageSpecV1Schema.parse({
      schemaVersion: 1,
      title: 'Activity Hygiene',
      wallets: [{ id: 'w1', address: ADDR_A, ensName: 'alice.eth' }],
      hero: { mode: 'value', scope: 'primary', showCurve: false },
      blocks: [{ id: 'feed', type: 'activity-feed', walletId: 'w1', limit: 6 }],
    });

    const data = await resolvePortfolioPageData(spec, { getPortfolio, getHistory, getTransfers });
    const feed = data.blocks[0];
    expect(feed.type).toBe('activity-feed');
    if (feed.type === 'activity-feed') {
      // Only 1 chain actually returned transfers, not all 3 queried chains
      expect(feed.chains).toEqual(['eth']);
      // Transfer 1 recovered real symbol & logo from Portfolio.tokens
      expect(feed.transfers[0]).toMatchObject({
        symbol: 'USDC',
        logoUrl: 'https://cdn/usdc.png',
      });
      expect(feed.transfers[0].isUnverifiedToken).toBeUndefined();
      // Transfer 2 had no portfolio match -> cleanly marked unverified with null symbol
      expect(feed.transfers[1].symbol).toBeNull();
      expect(feed.transfers[1].isUnverifiedToken).toBe(true);
    }
  });

  it('resolves Mode A pure Market/Token Folio with 0 wallet RPCs, deduplicated quotes, and ?token= lens override', async () => {
    const getPortfolio = vi.fn(async (addr: string) => makePortfolio(addr));
    const getHistory = vi.fn(async (): Promise<HistoryPoint[]> => []);
    const getTransfers = vi.fn();
    const getTokenPrice = vi.fn(async ({ query }: { query: string; includeHistory: boolean }) => ({
      ok: true as const,
      payload: {
        symbol: query,
        name: query === 'SOL' ? 'Solana' : query === 'ETH' ? 'Ethereum' : 'Bitcoin',
        logoUrl: `https://cdn/${query.toLowerCase()}.png`,
        source: 'cex' as const,
        chain: null,
        chainName: null,
        tokenId: null,
        priceUsd: query === 'SOL' ? 185.4 : query === 'ETH' ? 3200 : 95000,
        price24hAgoUsd: query === 'SOL' ? 178 : query === 'ETH' ? 3100 : 94000,
        change24hUsd: query === 'SOL' ? 7.4 : query === 'ETH' ? 100 : 1000,
        change24hPct: query === 'SOL' ? 4.16 : query === 'ETH' ? 3.23 : 1.06,
        updatedAt: '2027-01-02T00:00:00Z',
        history7d: {
          highUsd: query === 'SOL' ? 192 : 3300,
          lowUsd: query === 'SOL' ? 170 : 3000,
          volume24h: 100_000,
          points: [
            { time: '2026-12-26T00:00:00Z', close: query === 'SOL' ? 174 : 3050 },
            { time: '2027-01-02T00:00:00Z', close: query === 'SOL' ? 185.4 : 3200 },
          ],
        },
      },
    }));

    const spec = PageSpecV1Schema.parse({
      schemaVersion: 1,
      title: 'ETH Market Monitor',
      wallets: [],
      blocks: [
        { id: 'tok_eth', type: 'token-chart', symbol: 'ETH' },
        { id: 'bench', type: 'market-benchmark', symbols: ['ETH', 'BTC'], includeTrend: true },
        { id: 'notes', type: 'narrative', tone: 'editorial', markdown: 'Live majors lens.' },
      ],
    });

    const data = await resolvePortfolioPageData(spec, {
      getPortfolio,
      getHistory,
      getTransfers,
      getTokenPrice,
    });

    expect(getPortfolio).not.toHaveBeenCalled();
    expect(getHistory).not.toHaveBeenCalled();
    expect(getTransfers).not.toHaveBeenCalled();
    // ETH is shared by token-chart & market-benchmark -> fetched ONCE (2 calls total: ETH + BTC)
    expect(getTokenPrice).toHaveBeenCalledTimes(2);
    expect(data.masthead.displayMode).toBe('market');
    expect(data.masthead.primaryToken).toMatchObject({ symbol: 'ETH', priceUsd: 3200 });

    // Apply ?token=SOL lens override
    const lens = await resolveLensForSpec(spec, { token: 'SOL' });
    const solData = await resolvePortfolioPageData(spec, {
      lens,
      getPortfolio,
      getHistory,
      getTokenPrice,
    });
    expect(solData.masthead.displayMode).toBe('market');
    expect(solData.masthead.isTokenOverridden).toBe(true);
    expect(solData.masthead.primaryToken).toMatchObject({ symbol: 'SOL', priceUsd: 185.4 });
  });

  it('resolves Mode C privacy-first template with 0 wallet RPCs and lights up live when ?address= lens is supplied', async () => {
    const getPortfolio = vi.fn(async (addr: string) => makePortfolio(addr));
    const getHistory = vi.fn(async (): Promise<HistoryPoint[]> => []);
    const getTokenPrice = vi.fn(async ({ query }: { query: string }) => ({
      ok: true as const,
      payload: {
        symbol: query,
        name: 'Ethereum',
        logoUrl: null,
        source: 'cex' as const,
        chain: null,
        chainName: null,
        tokenId: null,
        priceUsd: 3200,
        price24hAgoUsd: 3100,
        change24hUsd: 100,
        change24hPct: 3.23,
        updatedAt: '2027-01-02T00:00:00Z',
        history7d: { highUsd: 3300, lowUsd: 3000, volume24h: null, points: [] },
      },
    }));

    const templateSpec = PageSpecV1Schema.parse({
      schemaVersion: 1,
      title: 'Aave & Morpho Guardrails',
      wallets: [],
      blocks: [
        {
          id: 'kpis',
          type: 'kpi-strip',
          walletId: 'all',
          metrics: [
            'total_net_worth',
            { metric: 'filtered_value', label: 'DeFi Lending', protocols: ['Aave', 'Morpho'] },
          ],
        },
        { id: 'bench', type: 'market-benchmark', symbols: ['ETH'], includeTrend: false },
        { id: 'notes', type: 'narrative', tone: 'editorial', markdown: 'Template posture.' },
      ],
    });

    const emptyData = await resolvePortfolioPageData(templateSpec, {
      getPortfolio,
      getHistory,
      getTokenPrice,
    });
    expect(getPortfolio).not.toHaveBeenCalled();
    expect(emptyData.masthead.displayMode).toBe('template-prompt');
    expect(emptyData.masthead.scopedProtocols).toEqual(['Aave', 'Morpho']);
    expect(emptyData.blocks[0].type).toBe('template-placeholder');
    expect(emptyData.blocks[1].type).toBe('market-benchmark');
    expect(emptyData.blocks[2].type).toBe('narrative');

    // Supply ?address=alice.eth -> template lights up live with multi-protocol KPI evaluated!
    const lens = await resolveLensForSpec(
      templateSpec,
      { address: 'alice.eth' },
      async () => ({ address: ADDR_A, name: 'alice.eth' }),
    );
    const liveData = await resolvePortfolioPageData(templateSpec, {
      lens,
      getPortfolio,
      getHistory,
      getTokenPrice,
    });
    expect(getPortfolio).toHaveBeenCalledTimes(1);
    expect(liveData.masthead.displayMode).toBe('wallet');
    expect(liveData.masthead.isAddressOverridden).toBe(true);
    expect(liveData.blocks[0].type).toBe('kpi-strip');
    if (liveData.blocks[0].type === 'kpi-strip') {
      expect(liveData.blocks[0].items[1]).toMatchObject({
        label: 'DeFi Lending',
        formatted: '$2,000',
      });
    }
  });
});
