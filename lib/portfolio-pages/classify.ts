import type { ChainTotal, Portfolio, TokenHolding } from '@/lib/types';
import type { AssetCategory } from './constants';

// Single source of truth for stablecoin classification across Folio aggregation, asset categories, and prompt selection.
export const STABLECOIN_SYMBOLS = new Set([
  'USDC',
  'USDC.E',
  'USDBC',
  'USDT',
  'USDT.E',
  'USDT0',
  'USD0',
  'USD1',
  'DAI',
  'SDAI',
  'USDS',
  'SUSDS',
  'USDE',
  'SUSDE',
  'PYUSD',
  'FDUSD',
  'TUSD',
  'FRAX',
  'BUSD',
  'LUSD',
  'GHO',
  'CRVUSD',
  'EURC',
  'USDB',
  'USDY',
]);

export const ETH_FAMILY_SYMBOLS = new Set([
  'ETH',
  'WETH',
  'STETH',
  'WSTETH',
  'CBETH',
  'RETH',
  'WEETH',
  'EETH',
  'METH',
  'RSETH',
  'EZETH',
  'FRXETH',
  'SFRXETH',
  'SWETH',
  'ANKRETH',
  'OSETH',
]);

export const BTC_FAMILY_SYMBOLS = new Set([
  'BTC',
  'WBTC',
  'CBBTC',
  'TBTC',
  'BTCB',
  'LBTC',
  'FBTC',
  'SOLVBTC',
]);

export const ASSET_CATEGORY_LABELS: Record<AssetCategory, string> = {
  stablecoin: 'Stablecoins',
  eth: 'ETH & Staked ETH',
  btc: 'BTC & Wrapped BTC',
  defi: 'DeFi Positions',
  other: 'Other Tokens',
};

export function isStablecoinSymbol(symbol: string): boolean {
  const upper = symbol.trim().toUpperCase();
  if (!upper) return false;
  if (STABLECOIN_SYMBOLS.has(upper)) return true;
  const cleaned = upper.replace(/[^A-Z0-9._-]/g, '').slice(0, 16);
  return Boolean(cleaned && STABLECOIN_SYMBOLS.has(cleaned));
}

export function classifyTokenSymbol(symbol: string): Exclude<AssetCategory, 'defi'> {
  const upper = symbol.trim().toUpperCase();
  if (isStablecoinSymbol(upper)) return 'stablecoin';
  if (ETH_FAMILY_SYMBOLS.has(upper)) return 'eth';
  if (BTC_FAMILY_SYMBOLS.has(upper)) return 'btc';
  return 'other';
}

export function classifyTokenHolding(token: Pick<TokenHolding, 'symbol'>): AssetCategory {
  return classifyTokenSymbol(token.symbol);
}

export interface PortfolioScopeFilter {
  chain?: string;
  protocols?: readonly string[];
  category?: AssetCategory;
}

export function matchesScopedProtocols(
  protocolName: string,
  scopedProtocols: readonly string[],
): boolean {
  if (scopedProtocols.length === 0) return true;
  const target = protocolName.toLowerCase();
  return scopedProtocols.some((p) => target.includes(p.toLowerCase()));
}

export function hasPortfolioScopeFilter(scope: PortfolioScopeFilter): boolean {
  return Boolean(scope.chain || (scope.protocols && scope.protocols.length > 0) || scope.category);
}

/**
 * Computes a filtered Portfolio slice for scoped KPIs and watchlist rules while preserving
 * exact chain totals, token subsets, DeFi protocol subsets, and category subsets.
 */
export function filterPortfolioByScope(
  portfolio: Portfolio,
  scope: PortfolioScopeFilter,
): Portfolio {
  const chainFilter = scope.chain?.trim().toLowerCase() || undefined;
  const scopedProtocols = scope.protocols ?? [];
  const hasProtocolFilter = scopedProtocols.length > 0;
  const categoryFilter = scope.category;

  if (!chainFilter && !hasProtocolFilter && !categoryFilter) {
    return portfolio;
  }

  // When a protocol filter is set, only DeFi positions matching any scoped protocol belong to the slice.
  const tokens = hasProtocolFilter
    ? []
    : portfolio.tokens.filter((t) => {
        if (chainFilter && t.chain.toLowerCase() !== chainFilter) return false;
        if (categoryFilter) {
          if (categoryFilter === 'defi') return false;
          return classifyTokenHolding(t) === categoryFilter;
        }
        return true;
      });

  const positions = portfolio.positions.filter((p) => {
    if (chainFilter && p.chain.toLowerCase() !== chainFilter) return false;
    if (hasProtocolFilter && !matchesScopedProtocols(p.protocol, scopedProtocols)) return false;
    if (categoryFilter && categoryFilter !== 'defi') return false;
    return true;
  });

  const chainValueMap = new Map<string, number>();
  for (const t of tokens) {
    chainValueMap.set(t.chain, (chainValueMap.get(t.chain) ?? 0) + t.value);
  }
  for (const p of positions) {
    chainValueMap.set(p.chain, (chainValueMap.get(p.chain) ?? 0) + p.net);
  }

  const total =
    tokens.reduce((sum, t) => sum + t.value, 0) +
    positions.reduce((sum, p) => sum + p.net, 0);
  const debt = positions.reduce((sum, p) => sum + p.debt, 0);

  const metaById = new Map(portfolio.chains.map((c) => [c.id, c]));
  const chains: ChainTotal[] = [...chainValueMap.entries()]
    .filter(([, val]) => val > 0)
    .map(([id, value]) => {
      const meta = metaById.get(id);
      return {
        id,
        name: meta?.name ?? id,
        logoUrl: meta?.logoUrl ?? null,
        value,
        share: total > 0 ? (value / total) * 100 : 0,
        firstSeen: meta?.firstSeen ?? null,
      };
    })
    .sort((a, b) => b.value - a.value);

  return {
    ...portfolio,
    total,
    debt,
    chains,
    tokens,
    positions,
  };
}
