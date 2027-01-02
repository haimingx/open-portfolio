import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type { HistoryPoint, Portfolio } from '@/lib/types';
import { resolvePortfolioPageData } from './resolve';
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
});
