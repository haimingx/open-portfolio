import { describe, expect, it } from 'vitest';
import type { Portfolio } from '@/lib/types';
import {
  classifyTokenHolding,
  classifyTokenSymbol,
  filterPortfolioByScope,
  hasPortfolioScopeFilter,
  isStablecoinSymbol,
} from './classify';

const SAMPLE_PORTFOLIO: Portfolio = {
  address: '0x1111111111111111111111111111111111111111',
  name: 'alice.eth',
  total: 25_000,
  debt: 2_000,
  generatedAt: 1_700_000_000_000,
  chains: [
    { id: 'eth', name: 'Ethereum', logoUrl: null, value: 18_000, share: 72, firstSeen: Date.UTC(2020, 0, 1) },
    { id: 'base', name: 'Base', logoUrl: null, value: 7_000, share: 28, firstSeen: Date.UTC(2023, 7, 1) },
  ],
  tokens: [
    { symbol: 'USDC', chain: 'eth', tokenId: '0xusdc', amount: 6_000, price: 1, value: 6_000, logoUrl: null },
    { symbol: 'cbETH', chain: 'base', tokenId: '0xcb', amount: 2, price: 3_500, value: 7_000, logoUrl: null },
    { symbol: 'WBTC', chain: 'eth', tokenId: '0xwbtc', amount: 0.05, price: 100_000, value: 5_000, logoUrl: null },
    { symbol: 'AAVE', chain: 'eth', tokenId: '0xaave', amount: 10, price: 200, value: 2_000, logoUrl: null },
    { symbol: 'PEPE', chain: 'eth', tokenId: '0xpepe', amount: 1_000, price: 1, value: 1_000, logoUrl: null },
  ],
  positions: [
    {
      poolId: '0xaave-pool',
      protocol: 'Aave V3',
      protocolLogoUrl: null,
      kind: 'Lending',
      chain: 'eth',
      assets: ['WETH', 'USDC'],
      net: 4_000,
      debt: 2_000,
      health: 1.65,
      supplied: [{ symbol: 'WETH', tokenId: '0xweth', amount: 2, price: 3_000, value: 6_000, logoUrl: null }],
      borrowed: [{ symbol: 'USDC', tokenId: '0xusdc', amount: 2_000, price: 1, value: 2_000, logoUrl: null }],
      rewards: [],
    },
  ],
  failedChains: [],
};

describe('asset classification and portfolio scope filtering', () => {
  it('classifies stablecoins, ETH family, BTC family, DeFi blue-chips, and other tokens accurately', () => {
    expect(classifyTokenSymbol('USDC')).toBe('stablecoin');
    expect(classifyTokenSymbol('usdc.e')).toBe('stablecoin');
    expect(classifyTokenSymbol('DAI')).toBe('stablecoin');
    expect(classifyTokenSymbol('USDe')).toBe('stablecoin');

    expect(classifyTokenSymbol('ETH')).toBe('eth');
    expect(classifyTokenSymbol('WETH')).toBe('eth');
    expect(classifyTokenSymbol('stETH')).toBe('eth');
    expect(classifyTokenSymbol('wstETH')).toBe('eth');
    expect(classifyTokenSymbol('cbETH')).toBe('eth');
    expect(classifyTokenSymbol('rETH')).toBe('eth');

    expect(classifyTokenSymbol('BTC')).toBe('btc');
    expect(classifyTokenSymbol('WBTC')).toBe('btc');
    expect(classifyTokenSymbol('cbBTC')).toBe('btc');
    expect(classifyTokenSymbol('tBTC')).toBe('btc');

    expect(classifyTokenSymbol('AAVE')).toBe('other');
    expect(classifyTokenSymbol('PEPE')).toBe('other');
    expect(classifyTokenSymbol('SOL')).toBe('other');
    expect(classifyTokenSymbol('')).toBe('other');

    expect(classifyTokenHolding(SAMPLE_PORTFOLIO.tokens[1])).toBe('eth');
    expect(isStablecoinSymbol('USDT0')).toBe(true);
    expect(isStablecoinSymbol('USD1')).toBe(true);
    expect(isStablecoinSymbol('USD₮0')).toBe(true);
    expect(isStablecoinSymbol('sDAI')).toBe(true);
  });

  it('filters portfolio cleanly by chain, protocol, and category without mutating the source', () => {
    expect(hasPortfolioScopeFilter({})).toBe(false);
    expect(hasPortfolioScopeFilter({ chain: 'base' })).toBe(true);

    const unchanged = filterPortfolioByScope(SAMPLE_PORTFOLIO, {});
    expect(unchanged).toBe(SAMPLE_PORTFOLIO);

    const baseOnly = filterPortfolioByScope(SAMPLE_PORTFOLIO, { chain: 'BASE' });
    expect(baseOnly.total).toBe(7_000);
    expect(baseOnly.debt).toBe(0);
    expect(baseOnly.tokens.map((t) => t.symbol)).toEqual(['cbETH']);
    expect(baseOnly.positions).toEqual([]);
    expect(baseOnly.chains.map((c) => c.id)).toEqual(['base']);

    const aaveOnly = filterPortfolioByScope(SAMPLE_PORTFOLIO, { protocols: ['aave'] });
    expect(aaveOnly.total).toBe(4_000);
    expect(aaveOnly.debt).toBe(2_000);
    expect(aaveOnly.tokens).toEqual([]);
    expect(aaveOnly.positions).toHaveLength(1);

    const defiOnly = filterPortfolioByScope(SAMPLE_PORTFOLIO, { category: 'defi' });
    expect(defiOnly.total).toBe(4_000); // DeFi positions only (Aave V3 4k)
    expect(defiOnly.tokens).toEqual([]);
    expect(defiOnly.positions).toHaveLength(1);

    const otherTokens = filterPortfolioByScope(SAMPLE_PORTFOLIO, { category: 'other' });
    expect(otherTokens.total).toBe(3_000); // AAVE (2k) + PEPE (1k)
    expect(otherTokens.tokens.map((t) => t.symbol)).toEqual(['AAVE', 'PEPE']);

    const ethFamily = filterPortfolioByScope(SAMPLE_PORTFOLIO, { category: 'eth' });
    expect(ethFamily.total).toBe(7_000);
    expect(ethFamily.tokens.map((t) => t.symbol)).toEqual(['cbETH']);
    expect(ethFamily.positions).toEqual([]);
  });
});
