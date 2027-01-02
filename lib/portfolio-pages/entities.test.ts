import { describe, expect, it } from 'vitest';
import {
  applyLensOverrides,
  extractSpecProtocols,
  extractSpecSymbols,
  hasTokenBlocks,
  hasWalletBlocks,
  requiresComparePair,
} from './entities';
import { buildLensQueryString, parseLensSearchParams } from './lens-url';
import { PageSpecV1Schema } from './spec';

const ADDR_A = '0x000000000000000000000000000000000000000a';
const ADDR_B = '0x000000000000000000000000000000000000000b';
const ADDR_C = '0x000000000000000000000000000000000000000c';

describe('portfolio-pages/entities', () => {
  it('detects wallet, compare, and token block dependencies and extracts symbols & protocols', () => {
    const marketSpec = PageSpecV1Schema.parse({
      schemaVersion: 1,
      title: 'ETH Market Pulse',
      wallets: [],
      blocks: [
        { id: 'eth_chart', type: 'token-chart', symbol: 'ETH' },
        { id: 'bench', type: 'market-benchmark', symbols: ['ETH', 'BTC', 'SOL'] },
        { id: 'notes', type: 'narrative', markdown: 'Evergreen framework.' },
      ],
    });
    expect(hasWalletBlocks(marketSpec)).toBe(false);
    expect(requiresComparePair(marketSpec)).toBe(false);
    expect(hasTokenBlocks(marketSpec)).toBe(true);
    expect(extractSpecSymbols(marketSpec)).toEqual(['ETH', 'BTC', 'SOL']);
    expect(extractSpecProtocols(marketSpec)).toEqual([]);

    const defiSpec = PageSpecV1Schema.parse({
      schemaVersion: 1,
      title: 'DeFi Risk Template',
      wallets: [],
      blocks: [
        {
          id: 'kpis',
          type: 'kpi-strip',
          metrics: [
            'total_net_worth',
            { metric: 'filtered_value', protocols: ['Aave', 'Compound'] },
          ],
        },
        {
          id: 'pos',
          type: 'holdings-table',
          protocols: ['Aave', 'Morpho'],
        },
      ],
    });
    expect(hasWalletBlocks(defiSpec)).toBe(true);
    expect(extractSpecProtocols(defiSpec)).toEqual(['Aave', 'Compound', 'Morpho']);
  });

  it('parses single, comma-separated, repeated, ?vs=, and ?token= lens params and gracefully flags invalid inputs', () => {
    expect(parseLensSearchParams(new URLSearchParams('address=vitalik.eth'))).toEqual({
      addresses: ['vitalik.eth'],
      vsAddress: null,
      tokens: [],
      error: null,
    });

    expect(
      parseLensSearchParams(new URLSearchParams(`address=${ADDR_A},vitalik.eth&address=${ADDR_B}`)),
    ).toEqual({
      addresses: [ADDR_A, 'vitalik.eth', ADDR_B],
      vsAddress: null,
      tokens: [],
      error: null,
    });

    expect(parseLensSearchParams(new URLSearchParams('address=vitalik.eth&vs=griff.eth'))).toEqual({
      addresses: ['vitalik.eth', 'griff.eth'],
      vsAddress: 'griff.eth',
      tokens: [],
      error: null,
    });

    expect(parseLensSearchParams(new URLSearchParams('token=$sol,btc,SOL,aave'))).toEqual({
      addresses: [],
      vsAddress: null,
      tokens: ['SOL', 'BTC', 'AAVE'],
      error: null,
    });

    const invalidAddr = parseLensSearchParams({ address: 'not-a-wallet!' });
    expect(invalidAddr.addresses).toEqual([]);
    expect(invalidAddr.error).toContain('Invalid address');

    const invalidTok = parseLensSearchParams({ token: '<script>' });
    expect(invalidTok.tokens).toEqual([]);
    expect(invalidTok.error).toContain('Invalid token');

    expect(buildLensQueryString({ addresses: ['vitalik.eth'], vs: 'griff.eth' })).toBe(
      '?address=vitalik.eth&vs=griff.eth',
    );
    expect(buildLensQueryString({ addresses: ['vitalik.eth', 'griff.eth'], tokens: ['sol', 'btc'] })).toBe(
      '?address=vitalik.eth%2Cgriff.eth&token=SOL%2CBTC',
    );
  });

  it('applies lens overrides and remaps stale multi-wallet walletId references cleanly to avoid $0 slices', () => {
    const multiSpec = PageSpecV1Schema.parse({
      schemaVersion: 1,
      title: 'Multi-Wallet Desk',
      wallets: [
        { id: 'w1', address: ADDR_A, label: 'Core' },
        { id: 'w2', address: ADDR_B, label: 'Vault' },
      ],
      blocks: [
        {
          id: 'kpis',
          type: 'kpi-strip',
          walletId: 'w2',
          metrics: ['total_net_worth', { metric: 'total_debt', walletId: 'w2' }],
        },
        {
          id: 'rules',
          type: 'watchlist-rules',
          rules: [{ id: 'r1', label: 'Debt', metric: 'total_debt', walletId: 'w2', op: '<=', target: 1000 }],
        },
        { id: 'chart', type: 'token-chart', symbol: 'ETH' },
        { id: 'bench', type: 'market-benchmark', symbols: ['ETH', 'BTC'] },
      ],
    });

    const overridden = applyLensOverrides(multiSpec, {
      wallets: [{ id: 'w1', address: ADDR_C, ensName: 'bob.eth' }],
      tokens: ['SOL', 'AAVE'],
    });

    expect(overridden.isOverridden).toBe(true);
    expect(overridden.isAddressOverridden).toBe(true);
    expect(overridden.isTokenOverridden).toBe(true);
    expect(overridden.spec.wallets).toHaveLength(1);
    expect(overridden.spec.wallets[0].address).toBe(ADDR_C);

    const kpiBlock = overridden.spec.blocks[0];
    expect(kpiBlock.type === 'kpi-strip' && kpiBlock.walletId).toBe('all');
    if (kpiBlock.type === 'kpi-strip' && typeof kpiBlock.metrics[1] !== 'string') {
      expect(kpiBlock.metrics[1].walletId).toBeUndefined();
    }

    const rulesBlock = overridden.spec.blocks[1];
    if (rulesBlock.type === 'watchlist-rules') {
      expect(rulesBlock.rules[0].walletId).toBeUndefined();
    }

    const chartBlock = overridden.spec.blocks[2];
    expect(chartBlock.type === 'token-chart' && chartBlock.symbol).toBe('SOL');

    const benchBlock = overridden.spec.blocks[3];
    expect(benchBlock.type === 'market-benchmark' && benchBlock.symbols).toEqual(['SOL', 'AAVE']);

    // Single-token pivot on a token-chart + market-benchmark Folio pivots token-chart while preserving the benchmark deck
    const singlePivot = applyLensOverrides(multiSpec, { tokens: ['BTC'] });
    const pivotedChart = singlePivot.spec.blocks[2];
    const pivotedBench = singlePivot.spec.blocks[3];
    expect(pivotedChart.type === 'token-chart' && pivotedChart.symbol).toBe('BTC');
    expect(pivotedBench.type === 'market-benchmark' && pivotedBench.symbols).toEqual(['ETH', 'BTC']);
  });
});
