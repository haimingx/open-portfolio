import { groupTokens } from '@/lib/portfolio';
import { sanitizeSymbol, sanitizeUntrustedLabel } from '@/lib/sanitize';
import type { ChainTotal, HistoryPoint, Portfolio, Position, TokenHolding } from '@/lib/types';
import {
  STABLECOIN_SYMBOLS,
  classifyTokenHolding,
  isStablecoinSymbol,
  matchesScopedProtocols,
} from './classify';
import type { AssetCategory } from './constants';
import type { HoldingsSortBy } from './spec';

export { STABLECOIN_SYMBOLS, isStablecoinSymbol };

const share = (part: number, total: number) => (total > 0 ? (part / total) * 100 : 0);

/**
 * Pure multi-wallet portfolio aggregation for 1..3 Portfolio objects.
 * Sums totals/debt/chains/identical tokens while preserving individual DeFi positions so health factors stay exact.
 */
export function combinePortfolioData(
  portfolios: readonly Portfolio[],
  options?: { address?: string; name?: string | null },
): Portfolio {
  if (portfolios.length === 0) {
    return {
      address: options?.address ?? '',
      name: options?.name ?? null,
      total: 0,
      debt: 0,
      chains: [],
      tokens: [],
      positions: [],
      failedChains: [],
      generatedAt: Date.now(),
    };
  }

  if (portfolios.length === 1) {
    const single = portfolios[0];
    return {
      ...single,
      address: options?.address ?? single.address,
      name: options?.name !== undefined ? options.name : single.name,
      chains: single.chains.map((c) => ({ ...c, share: share(c.value, single.total) })),
      tokens: single.tokens.map((t) => ({ ...t })),
      positions: single.positions.map((p) => ({ ...p })),
      failedChains: single.failedChains.map((f) => ({ ...f })),
    };
  }

  const chainMap = new Map<string, Omit<ChainTotal, 'share'>>();
  const tokenMap = new Map<string, TokenHolding>();
  const positions: Position[] = [];
  const failedMap = new Map<string, { id: string; name: string }>();

  let total = 0;
  let debt = 0;
  let oldestGeneratedAt = Infinity;

  for (const portfolio of portfolios) {
    total += portfolio.total;
    debt += portfolio.debt;
    if (portfolio.generatedAt < oldestGeneratedAt) {
      oldestGeneratedAt = portfolio.generatedAt;
    }

    for (const c of portfolio.chains) {
      const existing = chainMap.get(c.id);
      if (existing) {
        existing.value += c.value;
        if (!existing.logoUrl && c.logoUrl) existing.logoUrl = c.logoUrl;
        if (c.firstSeen !== null) {
          existing.firstSeen =
            existing.firstSeen === null ? c.firstSeen : Math.min(existing.firstSeen, c.firstSeen);
        }
      } else {
        chainMap.set(c.id, {
          id: c.id,
          name: c.name,
          logoUrl: c.logoUrl,
          value: c.value,
          firstSeen: c.firstSeen,
        });
      }
    }

    for (const t of portfolio.tokens) {
      const key = `${t.chain}:${t.tokenId}`;
      const existing = tokenMap.get(key);
      if (existing) {
        const nextAmount = existing.amount + t.amount;
        const nextValue = existing.value + t.value;
        const nextPrice =
          existing.price !== null || t.price !== null
            ? nextAmount > 0
              ? nextValue / nextAmount
              : (existing.price ?? t.price)
            : null;
        tokenMap.set(key, {
          ...existing,
          amount: nextAmount,
          value: nextValue,
          price: nextPrice,
          logoUrl: existing.logoUrl ?? t.logoUrl,
        });
      } else {
        tokenMap.set(key, { ...t });
      }
    }

    for (const p of portfolio.positions) {
      positions.push({ ...p });
    }

    for (const f of portfolio.failedChains) {
      if (!failedMap.has(f.id)) {
        failedMap.set(f.id, { ...f });
      }
    }
  }

  const chains: ChainTotal[] = [...chainMap.values()]
    .map((c) => ({ ...c, share: share(c.value, total) }))
    .sort((a, b) => b.value - a.value);

  const tokens = [...tokenMap.values()].sort((a, b) => b.value - a.value);
  positions.sort((a, b) => b.net - a.net);

  return {
    address: options?.address ?? portfolios[0].address,
    name: options?.name !== undefined ? options.name : null,
    total,
    debt,
    chains,
    tokens,
    positions,
    failedChains: [...failedMap.values()],
    generatedAt: Number.isFinite(oldestGeneratedAt) ? oldestGeneratedAt : Date.now(),
  };
}

/**
 * Combines 1..3 wallets' 7-day 4-hour valuation series aligned by ISO timestamp.
 * Any timestamp where an active participating wallet has a missing/null mark stays null so the chart never shows a false cliff.
 */
export function combineHistorySeries(
  seriesList: ReadonlyArray<ReadonlyArray<HistoryPoint>>,
): HistoryPoint[] {
  const active = seriesList.filter((s) => s.length > 0);
  if (active.length === 0) return [];
  if (active.length === 1) return active[0].map((pt) => ({ ...pt }));

  const maps = active.map((series) => new Map(series.map((pt) => [pt.time, pt.value])));
  const allTimes = new Set<string>();
  for (const series of active) {
    for (const pt of series) allTimes.add(pt.time);
  }
  const sortedTimes = [...allTimes].sort();

  return sortedTimes.map((time) => {
    let sum = 0;
    for (const map of maps) {
      const value = map.get(time);
      if (value === undefined || value === null || !Number.isFinite(value)) {
        return { time, value: null };
      }
      sum += value;
    }
    return { time, value: sum };
  });
}

export interface HistorySummary {
  pointsCount: number;
  startTime: string;
  endTime: string;
  startUsd: number;
  endUsd: number;
  deltaUsd: number;
  deltaPct: number | null;
  high: { time: string; valueUsd: number };
  low: { time: string; valueUsd: number };
  maxDrawdownPct: number;
  maxDrawdownAt: string | null;
}

export function summarizeHistoryPoints(points: readonly HistoryPoint[]): HistorySummary | null {
  const valid = points.filter(
    (p): p is { time: string; value: number } =>
      p.value !== null && Number.isFinite(p.value),
  );
  if (valid.length === 0) return null;

  const first = valid[0];
  const last = valid[valid.length - 1];
  const deltaUsd = last.value - first.value;
  const deltaPct = first.value > 0 ? (deltaUsd / first.value) * 100 : null;

  let high = valid[0];
  let low = valid[0];
  let peak = valid[0];
  let maxDrawdownPct = 0;
  let maxDrawdownAt: string | null = null;

  for (const pt of valid) {
    if (pt.value > high.value) high = pt;
    if (pt.value < low.value) low = pt;
    if (pt.value > peak.value) peak = pt;
    if (peak.value > 0) {
      const dd = ((peak.value - pt.value) / peak.value) * 100;
      if (dd > maxDrawdownPct) {
        maxDrawdownPct = dd;
        maxDrawdownAt = pt.time;
      }
    }
  }

  return {
    pointsCount: valid.length,
    startTime: first.time,
    endTime: last.time,
    startUsd: Number(first.value.toFixed(2)),
    endUsd: Number(last.value.toFixed(2)),
    deltaUsd: Number(deltaUsd.toFixed(2)),
    deltaPct: deltaPct !== null ? Number(deltaPct.toFixed(2)) : null,
    high: { time: high.time, valueUsd: Number(high.value.toFixed(2)) },
    low: { time: low.time, valueUsd: Number(low.value.toFixed(2)) },
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    maxDrawdownAt,
  };
}

/**
 * Estimates share of net portfolio value held in major fiat-pegged stablecoins
 * (wallet tokens plus net value of pure-stablecoin DeFi positions).
 */
export function computeStablecoinSharePct(portfolio: Portfolio): number {
  if (portfolio.total <= 0) return 0;
  let stableUsd = 0;
  for (const token of portfolio.tokens) {
    if (token.value > 0 && isStablecoinSymbol(token.symbol)) {
      stableUsd += token.value;
    }
  }
  for (const pos of portfolio.positions) {
    if (pos.net > 0 && pos.assets.length > 0 && pos.assets.every(isStablecoinSymbol)) {
      stableUsd += pos.net;
    }
  }
  return Math.min(100, Math.max(0, (stableUsd / portfolio.total) * 100));
}

export interface HoldingsQueryOptions {
  kind: 'all' | 'tokens' | 'positions';
  chain?: string;
  symbol?: string;
  protocols?: readonly string[];
  category?: AssetCategory;
  excludeSymbols?: readonly string[];
  sortBy?: HoldingsSortBy;
  filter: 'all' | 'unpriced' | 'dust';
  minUsd?: number;
  maxUsd?: number;
  merge: boolean;
  limit: number;
}

export interface QueriedTokenRow {
  key: string;
  symbol: string;
  chains: string[];
  amount: number;
  priceUsd: number | null;
  valueUsd: number;
  sharePct: number;
  logoUrl: string | null;
  unpriced?: boolean;
  perChain?: Array<{ chain: string; amount: number; valueUsd: number }>;
}

export interface QueriedPositionAsset {
  symbol: string;
  amount: number;
  priceUsd: number | null;
  valueUsd: number;
}

export interface QueriedPositionRow {
  key: string;
  protocol: string;
  kind: string;
  chain: string;
  assets: string[];
  netUsd: number;
  debtUsd: number;
  health: number | null;
  sharePct: number;
  protocolLogoUrl: string | null;
  supplied?: QueriedPositionAsset[];
  borrowed?: QueriedPositionAsset[];
  rewards?: QueriedPositionAsset[];
}

export interface HoldingsQueryResult {
  chainFilter: string | null;
  chainDisplayName: string | null;
  filter: 'all' | 'unpriced' | 'dust';
  totalMatchedTokens: number;
  totalMatchedPositions: number;
  totalMatchedCount: number;
  tokens: QueriedTokenRow[];
  positions: QueriedPositionRow[];
}

export function queryPortfolioHoldings(
  portfolio: Portfolio,
  options: HoldingsQueryOptions,
): HoldingsQueryResult {
  const chainFilter = options.chain?.toLowerCase();
  const symbolFilter = options.symbol?.trim().toLowerCase();
  const scopedProtocols = options.protocols ?? [];
  const hasProtocolFilter = scopedProtocols.length > 0;
  const categoryFilter = options.category;
  const excludeSet = new Set(
    (options.excludeSymbols ?? []).map((s) => s.trim().toUpperCase()).filter(Boolean),
  );
  const sortBy: HoldingsSortBy = options.sortBy ?? 'usd';
  const subsetFilter = options.filter;
  const minUsd = options.minUsd ?? 0;
  const dustCeiling = options.maxUsd ?? 10;
  const total = portfolio.total;

  // Protocol filter targets DeFi positions only; category 'defi' also targets DeFi positions only.
  const excludeAllTokens = hasProtocolFilter || categoryFilter === 'defi';

  const chainScopedTokens = excludeAllTokens
    ? []
    : chainFilter
      ? portfolio.tokens.filter((t) => t.chain === chainFilter)
      : portfolio.tokens;
  const shouldMerge = options.merge && !chainFilter;

  let grouped = groupTokens(chainScopedTokens, shouldMerge).filter((g) => {
    if (excludeSet.has(g.symbol.trim().toUpperCase())) return false;
    if (categoryFilter && classifyTokenHolding({ symbol: g.symbol }) !== categoryFilter) {
      return false;
    }
    const isUnpriced = g.price === null || g.price === 0;
    if (subsetFilter === 'unpriced') return isUnpriced;
    if (subsetFilter === 'dust') {
      return !isUnpriced && g.value > 0 && g.value < dustCeiling && g.value >= minUsd;
    }
    if (g.value < minUsd) return false;
    if (options.maxUsd !== undefined && g.value > options.maxUsd) return false;
    return true;
  });

  if (symbolFilter) {
    grouped = grouped.filter((g) => g.symbol.toLowerCase().includes(symbolFilter));
  }

  grouped.sort((a, b) => {
    if (symbolFilter) {
      const exactDiff =
        Number(b.symbol.toLowerCase() === symbolFilter) -
        Number(a.symbol.toLowerCase() === symbolFilter);
      if (exactDiff !== 0) return exactDiff;
    }
    switch (sortBy) {
      case 'name':
        return a.symbol.localeCompare(b.symbol);
      case 'price':
        return (b.price ?? -1) - (a.price ?? -1) || b.value - a.value;
      case 'share':
      case 'usd':
      default:
        return b.value - a.value;
    }
  });

  const totalMatchedTokens = options.kind === 'positions' ? 0 : grouped.length;
  const slicedTokens = options.kind === 'positions' ? [] : grouped.slice(0, options.limit);

  const tokens: QueriedTokenRow[] = slicedTokens.map((g) => {
    const isUnpriced = g.price === null || g.price === 0;
    let perChain: Array<{ chain: string; amount: number; valueUsd: number }> | undefined;
    if (g.holdings.length > 1) {
      const byChain = new Map<string, { amount: number; value: number }>();
      for (const h of g.holdings) {
        const prev = byChain.get(h.chain) ?? { amount: 0, value: 0 };
        prev.amount += h.amount;
        prev.value += h.value;
        byChain.set(h.chain, prev);
      }
      if (byChain.size > 1) {
        perChain = [...byChain.entries()]
          .sort((a, b) => b[1].value - a[1].value)
          .slice(0, 4)
          .map(([ch, agg]) => ({
            chain: ch,
            amount: Number(agg.amount.toPrecision(6)),
            valueUsd: Number(agg.value.toFixed(2)),
          }));
      }
    }
    return {
      key: g.key,
      symbol: sanitizeSymbol(g.symbol),
      chains: [...new Set(g.holdings.map((h) => h.chain))],
      amount: Number(g.amount.toPrecision(6)),
      priceUsd: g.price,
      valueUsd: Number(g.value.toFixed(2)),
      sharePct: total > 0 ? Number(((g.value / total) * 100).toFixed(1)) : 0,
      logoUrl: g.logoUrl,
      ...(isUnpriced ? { unpriced: true } : {}),
      ...(perChain ? { perChain } : {}),
    };
  });

  const includePositions =
    options.kind === 'positions' ||
    (options.kind === 'all' &&
      subsetFilter === 'all' &&
      (!categoryFilter || categoryFilter === 'defi'));

  const positionMatches = includePositions
    ? portfolio.positions
        .filter((p) => {
          if (chainFilter && p.chain !== chainFilter) return false;
          if (hasProtocolFilter && !matchesScopedProtocols(p.protocol, scopedProtocols)) {
            return false;
          }
          if (
            excludeSet.size > 0 &&
            p.assets.length > 0 &&
            p.assets.every((a) => excludeSet.has(a.trim().toUpperCase()))
          ) {
            return false;
          }
          if (Math.abs(p.net) < minUsd) return false;
          if (options.maxUsd !== undefined && Math.abs(p.net) > options.maxUsd) return false;
          if (!symbolFilter) return true;
          const inProtocol = p.protocol.toLowerCase().includes(symbolFilter);
          const inAssets = [...p.supplied, ...p.borrowed, ...p.rewards].some((a) =>
            a.symbol.toLowerCase().includes(symbolFilter),
          );
          return inProtocol || inAssets;
        })
        .sort((a, b) => {
          if (sortBy === 'name') return a.protocol.localeCompare(b.protocol);
          return b.net - a.net;
        })
    : [];

  const summarizeAssets = (assets: Position['supplied']): QueriedPositionAsset[] =>
    assets.slice(0, 5).map((a) => ({
      symbol: sanitizeSymbol(a.symbol),
      amount: Number(a.amount.toPrecision(6)),
      priceUsd: a.price,
      valueUsd: Number(a.value.toFixed(2)),
    }));

  const positions: QueriedPositionRow[] =
    options.kind === 'tokens'
      ? []
      : positionMatches.slice(0, options.limit).map((p, idx) => ({
          key: `${p.chain}:${p.poolId}:${idx}`,
          protocol: sanitizeUntrustedLabel(p.protocol, 48) || 'Protocol',
          kind: sanitizeUntrustedLabel(p.kind, 48) || 'Position',
          chain: p.chain,
          assets: p.assets.map((a) => sanitizeSymbol(a)),
          netUsd: Number(p.net.toFixed(2)),
          debtUsd: Number(p.debt.toFixed(2)),
          health: p.health !== null ? Number(p.health.toFixed(2)) : null,
          sharePct: total > 0 ? Number(((p.net / total) * 100).toFixed(1)) : 0,
          protocolLogoUrl: p.protocolLogoUrl,
          ...(p.supplied.length ? { supplied: summarizeAssets(p.supplied) } : {}),
          ...(p.borrowed.length ? { borrowed: summarizeAssets(p.borrowed) } : {}),
          ...(p.rewards.length ? { rewards: summarizeAssets(p.rewards) } : {}),
        }));

  const totalMatchedPositions = options.kind === 'tokens' ? 0 : positionMatches.length;
  const chainRow = chainFilter ? portfolio.chains.find((c) => c.id === chainFilter) : undefined;
  const chainDisplayName = chainRow
    ? sanitizeUntrustedLabel(chainRow.name, 40) || chainRow.id
    : chainFilter ?? null;

  return {
    chainFilter: chainFilter ?? null,
    chainDisplayName,
    filter: subsetFilter,
    totalMatchedTokens,
    totalMatchedPositions,
    totalMatchedCount: totalMatchedTokens + totalMatchedPositions,
    tokens,
    positions,
  };
}
