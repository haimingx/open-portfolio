import 'server-only';

import { compareWallets, type Comparison } from '@/lib/compare';
import { getPortfolio as defaultGetPortfolio } from '@/lib/fetch-portfolio';
import { formatDay, formatMoney, shortAddress } from '@/lib/format';
import { getHistory as defaultGetHistory } from '@/lib/history';
import {
  analyzePortfolioRisks,
  groupTokens,
  healthLevel,
  splitLayers,
  type Others,
} from '@/lib/portfolio';
import { sanitizeSymbol, sanitizeUntrustedLabel } from '@/lib/portfolio-agent/tools/server/shared';
import { storyData, type Story } from '@/lib/story';
import type { ChainMeta, ChainTotal, HistoryPoint, Portfolio } from '@/lib/types';
import {
  combineHistorySeries,
  combinePortfolioData,
  computeStablecoinSharePct,
  queryPortfolioHoldings,
  summarizeHistoryPoints,
  type HistorySummary,
  type QueriedPositionRow,
  type QueriedTokenRow,
} from './aggregate';
import type { KpiMetric, PageBlock, PageSpecV1, PageWallet } from './spec';

export interface ResolvedWalletSummary {
  id: string;
  address: string;
  ensName: string | null;
  label: string | null;
  displayLabel: string;
  path: string;
  totalUsd: number;
  debtUsd: number;
  chainCount: number;
  age: string | null;
}

export interface ResolvedMastheadCompare {
  first: ResolvedWalletSummary;
  second: ResolvedWalletSummary;
  verdict: Comparison;
  firstCurve: HistoryPoint[];
  secondCurve: HistoryPoint[];
  firstLayers: ChainTotal[];
  firstOthers: Others | null;
  secondLayers: ChainTotal[];
  secondOthers: Others | null;
}

export interface ResolvedPageMasthead {
  title: string;
  subtitle: string | null;
  mode: PageSpecV1['hero']['mode'];
  scope: PageSpecV1['hero']['scope'];
  showCurve: boolean;
  generatedAt: number;
  totalUsd: number;
  debtUsd: number;
  tokensUsd: number;
  positionsUsd: number;
  chainCount: number;
  failedChains: string[];
  wallets: ResolvedWalletSummary[];
  story: Story | null;
  compare: ResolvedMastheadCompare | null;
  curvePoints: HistoryPoint[];
  // Underlying hero chain layers & others for compact mastheads and OG cards.
  heroLayers: ChainTotal[];
  heroOthers: Others | null;
}

export interface ResolvedKpiItem {
  metric: KpiMetric;
  label: string;
  formatted: string;
  sublabel?: string;
  tone?: 'default' | 'positive' | 'negative' | 'low' | 'critical';
}

export interface ResolvedKpiStripBlock {
  id: string;
  type: 'kpi-strip';
  title?: string;
  walletId: string;
  items: ResolvedKpiItem[];
}

export interface ResolvedChainStrataBlock {
  id: string;
  type: 'chain-strata';
  title?: string;
  walletId: string;
  variant: 'layers' | 'story' | 'bar';
  totalUsd: number;
  chains: ChainTotal[];
  layers: ChainTotal[];
  others: Others | null;
  story: Story | null;
}

export interface ResolvedTrendChartBlock {
  id: string;
  type: 'trend-chart';
  title?: string;
  walletId: string;
  points: HistoryPoint[];
  summary: HistorySummary | null;
}

export interface ResolvedHoldingsTableBlock {
  id: string;
  type: 'holdings-table';
  title?: string;
  walletId: string;
  kind: 'all' | 'tokens' | 'positions';
  filter: 'all' | 'unpriced' | 'dust';
  chainFilter: string | null;
  chainDisplayName: string | null;
  totalUsd: number;
  totalMatchedCount: number;
  tokens: QueriedTokenRow[];
  positions: QueriedPositionRow[];
  chainNames: Record<string, string>;
  chainLogos: Record<string, string | null>;
}

export interface ResolvedDebtPosition {
  key: string;
  protocol: string;
  chain: string;
  chainName: string;
  kind: string;
  netUsd: number;
  debtUsd: number;
  health: number | null;
  liquidationBufferPct: number | null;
  severity: 'critical' | 'low' | null;
  supplied: Array<{ symbol: string; valueUsd: number }>;
  borrowed: Array<{ symbol: string; valueUsd: number }>;
}

export interface ResolvedDefiRiskBlock {
  id: string;
  type: 'defi-risk';
  title?: string;
  walletId: string;
  chainFilter: string | null;
  showHealthySummary: boolean;
  totalUsd: number;
  totalDebtUsd: number;
  largestHolding: { name: string; valueUsd: number; sharePct: number } | null;
  largestChain: { id: string; name: string; sharePct: number } | null;
  criticalCount: number;
  lowHealthCount: number;
  unpricedCount: number;
  zeroPriceCount: number;
  failedChains: string[];
  debtPositions: ResolvedDebtPosition[];
}

export interface ResolvedCompareSide {
  id: string;
  address: string;
  path: string;
  label: string;
  totalUsd: number;
  debtUsd: number;
  debtRatioPct: number;
  chainCount: number;
  positionCount: number;
  criticalCount: number;
  lowHealthCount: number;
  failedChains: string[];
  age: string | null;
  topTokens: Array<{ symbol: string; valueUsd: number }>;
}

export interface ResolvedWalletCompareBlock {
  id: string;
  type: 'wallet-compare';
  title?: string;
  first: ResolvedCompareSide;
  second: ResolvedCompareSide;
  verdict: Comparison;
  sharedChains: string[];
  onlyFirstChains: string[];
  onlySecondChains: string[];
  sharedTokens: Array<{ symbol: string; firstValueUsd: number; secondValueUsd: number }>;
  onlyFirstTopTokens: Array<{ symbol: string; valueUsd: number }>;
  onlySecondTopTokens: Array<{ symbol: string; valueUsd: number }>;
}

export interface ResolvedNarrativeBlock {
  id: string;
  type: 'narrative';
  title?: string;
  tone: 'editorial' | 'callout';
  markdown: string;
}

export type ResolvedPageBlock =
  | ResolvedKpiStripBlock
  | ResolvedChainStrataBlock
  | ResolvedTrendChartBlock
  | ResolvedHoldingsTableBlock
  | ResolvedDefiRiskBlock
  | ResolvedWalletCompareBlock
  | ResolvedNarrativeBlock;

export interface ResolvedPortfolioPageData {
  masthead: ResolvedPageMasthead;
  blocks: ResolvedPageBlock[];
  resolvedAt: number;
}

export interface ResolvePageDataOptions {
  getPortfolio?: (address: string) => Promise<Portfolio>;
  getHistory?: (address: string, chains: ChainMeta[], now?: number) => Promise<HistoryPoint[]>;
  historyBudgetMs?: number;
  now?: number;
}

function sanitizePortfolio(portfolio: Portfolio, specWallet?: PageWallet): Portfolio {
  const safeName = sanitizeUntrustedLabel(specWallet?.ensName ?? portfolio.name, 80) || null;
  return {
    ...portfolio,
    name: safeName,
    chains: portfolio.chains.map((c) => ({
      ...c,
      name: sanitizeUntrustedLabel(c.name, 40) || c.id,
    })),
    tokens: portfolio.tokens.map((t) => ({
      ...t,
      symbol: sanitizeSymbol(t.symbol),
    })),
    positions: portfolio.positions.map((p) => ({
      ...p,
      protocol: sanitizeUntrustedLabel(p.protocol, 48) || 'Protocol',
      kind: sanitizeUntrustedLabel(p.kind, 48) || 'Position',
      assets: p.assets.map((a) => sanitizeSymbol(a)),
      supplied: p.supplied.map((a) => ({ ...a, symbol: sanitizeSymbol(a.symbol) })),
      borrowed: p.borrowed.map((a) => ({ ...a, symbol: sanitizeSymbol(a.symbol) })),
      rewards: p.rewards.map((a) => ({ ...a, symbol: sanitizeSymbol(a.symbol) })),
    })),
    failedChains: portfolio.failedChains.map((f) => ({
      ...f,
      name: sanitizeUntrustedLabel(f.name, 40) || f.id,
    })),
  };
}

function buildWalletSummary(wallet: PageWallet, portfolio: Portfolio): ResolvedWalletSummary {
  const ensName = portfolio.name;
  const label = wallet.label ? sanitizeUntrustedLabel(wallet.label, 40) || null : null;
  const displayLabel = label ?? ensName ?? shortAddress(wallet.address);
  const story = storyData(portfolio);
  return {
    id: wallet.id,
    address: wallet.address,
    ensName,
    label,
    displayLabel,
    path: ensName ?? wallet.address,
    totalUsd: Number(portfolio.total.toFixed(2)),
    debtUsd: Number(portfolio.debt.toFixed(2)),
    chainCount: portfolio.chains.length,
    age: story?.age ?? null,
  };
}

function collectHistoryWalletIds(spec: PageSpecV1): Set<string> {
  const needed = new Set<string>();
  const addScope = (scopeId: string) => {
    if (scopeId === 'all') {
      for (const w of spec.wallets) needed.add(w.id);
    } else {
      needed.add(scopeId);
    }
  };

  if (spec.hero.showCurve) {
    if (spec.hero.mode === 'compare' && spec.wallets.length >= 2) {
      needed.add(spec.wallets[0].id);
      needed.add(spec.wallets[1].id);
    } else if (spec.hero.scope === 'primary') {
      needed.add(spec.wallets[0].id);
    } else {
      addScope('all');
    }
  }

  for (const block of spec.blocks) {
    if (block.type === 'trend-chart') {
      addScope(block.walletId);
    } else if (block.type === 'kpi-strip' && block.metrics.includes('seven_day_change_pct')) {
      addScope(block.walletId);
    }
  }

  return needed;
}

async function fetchHistoryWithBudget(
  address: string,
  portfolio: Portfolio,
  getHistoryFn: (address: string, chains: ChainMeta[], now?: number) => Promise<HistoryPoint[]>,
  budgetMs?: number,
  now?: number,
): Promise<HistoryPoint[]> {
  if (portfolio.chains.length === 0) return [];
  const chains: ChainMeta[] = portfolio.chains.map((c) => ({
    id: c.id,
    name: c.name,
    chainId: 0,
    logoUrl: c.logoUrl,
    nativeSymbol: '',
    firstSeen: c.firstSeen,
  }));

  const work = getHistoryFn(address, chains, now).catch(() => [] as HistoryPoint[]);
  if (!budgetMs || budgetMs <= 0) {
    return work;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<HistoryPoint[]>((resolve) => {
    timer = setTimeout(() => resolve([]), budgetMs);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function applyMaxChains(
  layers: ChainTotal[],
  others: Others | null,
  maxChains?: number,
): { layers: ChainTotal[]; others: Others | null } {
  if (!maxChains || layers.length <= maxChains) {
    return { layers, others };
  }
  // Layers are ordered smallest-to-largest; keep the largest maxChains layers and fold the smallest overflow into others.
  const overflowCount = layers.length - maxChains;
  const overflow = layers.slice(0, overflowCount);
  const kept = layers.slice(overflowCount);
  const mergedOthersChains = [...overflow, ...(others?.chains ?? [])].sort(
    (a, b) => b.value - a.value,
  );
  return {
    layers: kept,
    others: {
      chains: mergedOthersChains,
      value: mergedOthersChains.reduce((s, c) => s + c.value, 0),
      share: mergedOthersChains.reduce((s, c) => s + c.share, 0),
    },
  };
}

function resolveKpiMetric(
  metric: KpiMetric,
  portfolio: Portfolio,
  historyPoints: readonly HistoryPoint[],
): ResolvedKpiItem {
  const risks = analyzePortfolioRisks(portfolio);

  switch (metric) {
    case 'total_net_worth':
      return {
        metric,
        label: 'Net Worth',
        formatted: formatMoney(portfolio.total),
      };
    case 'total_debt':
      return {
        metric,
        label: 'Total Debt',
        formatted: formatMoney(portfolio.debt),
        ...(portfolio.debt > 0 && portfolio.total > 0
          ? { sublabel: `${((portfolio.debt / portfolio.total) * 100).toFixed(1)}% of net worth` }
          : {}),
      };
    case 'chain_count':
      return {
        metric,
        label: 'Active Chains',
        formatted: String(portfolio.chains.length),
      };
    case 'token_count':
      return {
        metric,
        label: 'Tokens',
        formatted: String(portfolio.tokens.length),
      };
    case 'position_count':
      return {
        metric,
        label: 'DeFi Positions',
        formatted: String(portfolio.positions.length),
      };
    case 'top_holding_share':
      return {
        metric,
        label: 'Top Holding',
        formatted: risks.largestHolding ? `${risks.largestHolding.share.toFixed(1)}%` : '—',
        ...(risks.largestHolding ? { sublabel: risks.largestHolding.name } : {}),
      };
    case 'top_chain_share':
      return {
        metric,
        label: 'Top Chain',
        formatted: risks.largestChain ? `${risks.largestChain.share.toFixed(1)}%` : '—',
        ...(risks.largestChain ? { sublabel: risks.largestChain.name } : {}),
      };
    case 'stablecoin_share': {
      const pct = computeStablecoinSharePct(portfolio);
      return {
        metric,
        label: 'Stablecoin Share',
        formatted: `${pct.toFixed(1)}%`,
      };
    }
    case 'lowest_health_factor': {
      const lowest = risks.lowestHealthPosition;
      if (!lowest || lowest.health === null) {
        return {
          metric,
          label: 'Lowest Health',
          formatted: 'None',
          sublabel: 'No borrowed health factor',
        };
      }
      const level = healthLevel(lowest.health);
      return {
        metric,
        label: 'Lowest Health',
        formatted: lowest.health.toFixed(2),
        sublabel: lowest.protocol,
        tone: level ?? 'default',
      };
    }
    case 'seven_day_change_pct': {
      const summary = summarizeHistoryPoints(historyPoints);
      if (!summary || summary.deltaPct === null) {
        return {
          metric,
          label: '7d Change',
          formatted: '—',
        };
      }
      const sign = summary.deltaPct > 0 ? '+' : '';
      return {
        metric,
        label: '7d Change',
        formatted: `${sign}${summary.deltaPct.toFixed(1)}%`,
        sublabel: `${summary.deltaUsd >= 0 ? '+' : ''}${formatMoney(summary.deltaUsd)}`,
        tone: summary.deltaPct > 0 ? 'positive' : summary.deltaPct < 0 ? 'negative' : 'default',
      };
    }
    case 'wallet_age': {
      const story = storyData(portfolio);
      return {
        metric,
        label: 'On-Chain Age',
        formatted: story?.age ?? '—',
        ...(story ? { sublabel: `Since ${formatDay(story.since)}` } : {}),
      };
    }
  }
}

function buildCompareSide(
  wallet: PageWallet,
  portfolio: Portfolio,
  summary: ResolvedWalletSummary,
): ResolvedCompareSide {
  const grouped = groupTokens(portfolio.tokens, true);
  const risks = analyzePortfolioRisks(portfolio, grouped);
  return {
    id: wallet.id,
    address: wallet.address,
    path: summary.path,
    label: summary.displayLabel,
    totalUsd: Number(portfolio.total.toFixed(2)),
    debtUsd: Number(portfolio.debt.toFixed(2)),
    debtRatioPct: portfolio.total > 0 ? Number(((portfolio.debt / portfolio.total) * 100).toFixed(1)) : 0,
    chainCount: portfolio.chains.length,
    positionCount: portfolio.positions.length,
    criticalCount: risks.criticalPositions.length,
    lowHealthCount: risks.lowHealthPositions.length,
    failedChains: portfolio.failedChains.map((c) => c.name),
    age: summary.age,
    topTokens: grouped.slice(0, 5).map((g) => ({
      symbol: g.symbol,
      valueUsd: Number(g.value.toFixed(2)),
    })),
  };
}

function resolveBlock(
  block: PageBlock,
  getScopedPortfolio: (walletId: string) => Portfolio,
  getScopedHistory: (walletId: string) => HistoryPoint[],
  walletsById: Map<string, PageWallet>,
  portfoliosById: Map<string, Portfolio>,
  summariesById: Map<string, ResolvedWalletSummary>,
): ResolvedPageBlock {
  switch (block.type) {
    case 'kpi-strip': {
      const p = getScopedPortfolio(block.walletId);
      const history = block.metrics.includes('seven_day_change_pct')
        ? getScopedHistory(block.walletId)
        : [];
      return {
        id: block.id,
        type: 'kpi-strip',
        ...(block.title ? { title: block.title } : {}),
        walletId: block.walletId,
        items: block.metrics.map((metric) => resolveKpiMetric(metric, p, history)),
      };
    }

    case 'chain-strata': {
      const p = getScopedPortfolio(block.walletId);
      const split = splitLayers(p.chains);
      const bounded = applyMaxChains(split.layers, split.others, block.maxChains);
      const story = block.variant === 'story' ? storyData(p) : null;
      return {
        id: block.id,
        type: 'chain-strata',
        ...(block.title ? { title: block.title } : {}),
        walletId: block.walletId,
        variant: block.variant,
        totalUsd: p.total,
        chains: p.chains,
        layers: bounded.layers,
        others: bounded.others,
        story,
      };
    }

    case 'trend-chart': {
      const points = getScopedHistory(block.walletId);
      return {
        id: block.id,
        type: 'trend-chart',
        ...(block.title ? { title: block.title } : {}),
        walletId: block.walletId,
        points,
        summary: summarizeHistoryPoints(points),
      };
    }

    case 'holdings-table': {
      const p = getScopedPortfolio(block.walletId);
      const queried = queryPortfolioHoldings(p, {
        kind: block.kind,
        chain: block.chain,
        symbol: block.symbol,
        filter: block.filter,
        minUsd: block.minUsd,
        merge: block.merge,
        limit: block.limit,
      });
      const chainNames = Object.fromEntries(p.chains.map((c) => [c.id, c.name]));
      const chainLogos = Object.fromEntries(p.chains.map((c) => [c.id, c.logoUrl]));
      return {
        id: block.id,
        type: 'holdings-table',
        ...(block.title ? { title: block.title } : {}),
        walletId: block.walletId,
        kind: block.kind,
        filter: queried.filter,
        chainFilter: queried.chainFilter,
        chainDisplayName: queried.chainDisplayName,
        totalUsd: p.total,
        totalMatchedCount: queried.totalMatchedCount,
        tokens: queried.tokens,
        positions: queried.positions,
        chainNames,
        chainLogos,
      };
    }

    case 'defi-risk': {
      const p = getScopedPortfolio(block.walletId);
      const chainFilter = block.chain?.toLowerCase() ?? null;
      const scopedPositions = chainFilter
        ? p.positions.filter((pos) => pos.chain === chainFilter)
        : p.positions;
      const scopedPortfolio: Portfolio = chainFilter
        ? {
            ...p,
            chains: p.chains.filter((c) => c.id === chainFilter),
            tokens: p.tokens.filter((t) => t.chain === chainFilter),
            positions: scopedPositions,
            total: p.chains.find((c) => c.id === chainFilter)?.value ?? 0,
            debt: scopedPositions.reduce((sum, pos) => sum + pos.debt, 0),
          }
        : p;
      const grouped = groupTokens(scopedPortfolio.tokens, true);
      const risks = analyzePortfolioRisks(scopedPortfolio, grouped);
      const chainName = (id: string) => p.chains.find((c) => c.id === id)?.name ?? id;

      return {
        id: block.id,
        type: 'defi-risk',
        ...(block.title ? { title: block.title } : {}),
        walletId: block.walletId,
        chainFilter,
        showHealthySummary: block.showHealthySummary,
        totalUsd: Number(scopedPortfolio.total.toFixed(2)),
        totalDebtUsd: Number(risks.totalDebt.toFixed(2)),
        largestHolding: risks.largestHolding
          ? {
              name: risks.largestHolding.name,
              valueUsd: Number(risks.largestHolding.value.toFixed(2)),
              sharePct: Number(risks.largestHolding.share.toFixed(1)),
            }
          : null,
        largestChain: risks.largestChain
          ? {
              id: risks.largestChain.id,
              name: risks.largestChain.name,
              sharePct: Number(risks.largestChain.share.toFixed(1)),
            }
          : null,
        criticalCount: risks.criticalPositions.length,
        lowHealthCount: risks.lowHealthPositions.length,
        unpricedCount: scopedPortfolio.tokens.filter((t) => t.price === null).length,
        zeroPriceCount: scopedPortfolio.tokens.filter((t) => t.price === 0).length,
        failedChains: p.failedChains.map((c) => c.name),
        debtPositions: risks.borrowedPositions.map((pos, idx) => ({
          key: `${pos.chain}:${pos.poolId}:${idx}`,
          protocol: pos.protocol,
          chain: pos.chain,
          chainName: chainName(pos.chain),
          kind: pos.kind,
          netUsd: Number(pos.net.toFixed(2)),
          debtUsd: Number(pos.debt.toFixed(2)),
          health: pos.health !== null ? Number(pos.health.toFixed(2)) : null,
          liquidationBufferPct:
            pos.health !== null
              ? pos.health > 1
                ? Number((((pos.health - 1) / pos.health) * 100).toFixed(1))
                : 0
              : null,
          severity: pos.health !== null ? healthLevel(pos.health) : null,
          supplied: pos.supplied
            .slice(0, 4)
            .map((a) => ({ symbol: a.symbol, valueUsd: Number(a.value.toFixed(2)) })),
          borrowed: pos.borrowed
            .slice(0, 4)
            .map((a) => ({ symbol: a.symbol, valueUsd: Number(a.value.toFixed(2)) })),
        })),
      };
    }

    case 'wallet-compare': {
      const wA = walletsById.get(block.firstWalletId)!;
      const wB = walletsById.get(block.secondWalletId)!;
      const pA = portfoliosById.get(block.firstWalletId)!;
      const pB = portfoliosById.get(block.secondWalletId)!;
      const sA = summariesById.get(block.firstWalletId)!;
      const sB = summariesById.get(block.secondWalletId)!;

      const verdict = compareWallets(pA, pB);
      const chainsA = new Set(pA.chains.map((c) => c.id));
      const chainsB = new Set(pB.chains.map((c) => c.id));
      const sharedChains = [...chainsA].filter((id) => chainsB.has(id));
      const onlyFirstChains = [...chainsA].filter((id) => !chainsB.has(id));
      const onlySecondChains = [...chainsB].filter((id) => !chainsA.has(id));

      const groupedA = groupTokens(pA.tokens, true);
      const groupedB = groupTokens(pB.tokens, true);

      const mapA = new Map<string, { symbol: string; valueUsd: number }>();
      for (const g of groupedA) {
        const key = g.symbol.toUpperCase();
        const prev = mapA.get(key);
        mapA.set(key, { symbol: g.symbol, valueUsd: (prev?.valueUsd ?? 0) + g.value });
      }
      const mapB = new Map<string, { symbol: string; valueUsd: number }>();
      for (const g of groupedB) {
        const key = g.symbol.toUpperCase();
        const prev = mapB.get(key);
        mapB.set(key, { symbol: g.symbol, valueUsd: (prev?.valueUsd ?? 0) + g.value });
      }

      const sharedTokens = [...mapA.entries()]
        .filter(([sym]) => mapB.has(sym))
        .map(([sym, entryA]) => {
          const entryB = mapB.get(sym)!;
          return {
            symbol: entryA.symbol,
            firstValueUsd: Number(entryA.valueUsd.toFixed(2)),
            secondValueUsd: Number(entryB.valueUsd.toFixed(2)),
          };
        })
        .sort((x, y) => y.firstValueUsd + y.secondValueUsd - (x.firstValueUsd + x.secondValueUsd))
        .slice(0, 8);

      const onlyFirstTopTokens = [...mapA.entries()]
        .filter(([sym]) => !mapB.has(sym))
        .map(([, e]) => ({ symbol: e.symbol, valueUsd: Number(e.valueUsd.toFixed(2)) }))
        .sort((x, y) => y.valueUsd - x.valueUsd)
        .slice(0, 4);

      const onlySecondTopTokens = [...mapB.entries()]
        .filter(([sym]) => !mapA.has(sym))
        .map(([, e]) => ({ symbol: e.symbol, valueUsd: Number(e.valueUsd.toFixed(2)) }))
        .sort((x, y) => y.valueUsd - x.valueUsd)
        .slice(0, 4);

      return {
        id: block.id,
        type: 'wallet-compare',
        ...(block.title ? { title: block.title } : {}),
        first: buildCompareSide(wA, pA, sA),
        second: buildCompareSide(wB, pB, sB),
        verdict,
        sharedChains,
        onlyFirstChains,
        onlySecondChains,
        sharedTokens,
        onlyFirstTopTokens,
        onlySecondTopTokens,
      };
    }

    case 'narrative':
      return {
        id: block.id,
        type: 'narrative',
        ...(block.title ? { title: block.title } : {}),
        tone: block.tone,
        markdown: block.markdown,
      };
  }
}

/**
 * Live-only page data resolver: deduplicates wallet addresses, reads getPortfolio() in parallel
 * through the shared 60s cache, selectively fetches 7-day history only when needed, sanitizes
 * untrusted on-chain labels, and computes typed render payloads for masthead + all blocks.
 */
export async function resolvePortfolioPageData(
  spec: PageSpecV1,
  options: ResolvePageDataOptions = {},
): Promise<ResolvedPortfolioPageData> {
  const getPortfolioFn = options.getPortfolio ?? defaultGetPortfolio;
  const getHistoryFn = options.getHistory ?? defaultGetHistory;

  // 1. Deduplicate addresses defensively and fetch live portfolios in parallel.
  const uniqueAddresses = [...new Set(spec.wallets.map((w) => w.address.toLowerCase()))];
  const rawEntries = await Promise.all(
    uniqueAddresses.map(async (address) => [address, await getPortfolioFn(address)] as const),
  );
  const rawByAddress = new Map<string, Portfolio>(rawEntries);

  const walletsById = new Map<string, PageWallet>();
  const portfoliosById = new Map<string, Portfolio>();
  const summariesById = new Map<string, ResolvedWalletSummary>();
  const sanitizedPortfolios: Portfolio[] = [];

  for (const w of spec.wallets) {
    const raw = rawByAddress.get(w.address.toLowerCase())!;
    const clean = sanitizePortfolio(raw, w);
    walletsById.set(w.id, w);
    portfoliosById.set(w.id, clean);
    summariesById.set(w.id, buildWalletSummary(w, clean));
    sanitizedPortfolios.push(clean);
  }

  const combinedPortfolio = combinePortfolioData(sanitizedPortfolios);
  const primaryPortfolio = sanitizedPortfolios[0];

  // 2. Selectively fetch 7-day history only for wallets required by hero.showCurve, trend-chart, or seven_day_change_pct KPI.
  const historyWalletIds = collectHistoryWalletIds(spec);
  const historyByAddress = new Map<string, HistoryPoint[]>();

  if (historyWalletIds.size > 0) {
    const neededAddresses = [
      ...new Set(
        [...historyWalletIds]
          .map((id) => walletsById.get(id)?.address.toLowerCase())
          .filter((addr): addr is string => Boolean(addr)),
      ),
    ];

    const historyEntries = await Promise.all(
      neededAddresses.map(async (addr) => {
        const walletObj = spec.wallets.find((w) => w.address.toLowerCase() === addr);
        const portfolio = walletObj ? portfoliosById.get(walletObj.id)! : rawByAddress.get(addr)!;
        const points = await fetchHistoryWithBudget(
          addr,
          portfolio,
          getHistoryFn,
          options.historyBudgetMs,
          options.now,
        );
        return [addr, points] as const;
      }),
    );

    for (const [addr, points] of historyEntries) {
      historyByAddress.set(addr, points);
    }
  }

  const getScopedPortfolio = (walletId: string): Portfolio => {
    if (walletId === 'all') return combinedPortfolio;
    return portfoliosById.get(walletId) ?? combinedPortfolio;
  };

  let combinedHistoryCache: HistoryPoint[] | null = null;
  const getScopedHistory = (walletId: string): HistoryPoint[] => {
    if (walletId === 'all') {
      if (!combinedHistoryCache) {
        const series = spec.wallets.map(
          (w) => historyByAddress.get(w.address.toLowerCase()) ?? [],
        );
        combinedHistoryCache = combineHistorySeries(series);
      }
      return combinedHistoryCache;
    }
    const w = walletsById.get(walletId);
    if (!w) return [];
    return historyByAddress.get(w.address.toLowerCase()) ?? [];
  };

  // 3. Build masthead payload.
  const heroPortfolio =
    spec.hero.scope === 'primary' ? primaryPortfolio : combinedPortfolio;
  const heroSplit = splitLayers(heroPortfolio.chains);
  const heroCurvePoints = spec.hero.showCurve
    ? getScopedHistory(spec.hero.scope === 'primary' ? spec.wallets[0].id : 'all')
    : [];

  let compareMasthead: ResolvedMastheadCompare | null = null;
  if (spec.hero.mode === 'compare' && spec.wallets.length >= 2) {
    const [w1, w2] = spec.wallets;
    const p1 = portfoliosById.get(w1.id)!;
    const p2 = portfoliosById.get(w2.id)!;
    const split1 = splitLayers(p1.chains);
    const split2 = splitLayers(p2.chains);
    compareMasthead = {
      first: summariesById.get(w1.id)!,
      second: summariesById.get(w2.id)!,
      verdict: compareWallets(p1, p2),
      firstCurve: spec.hero.showCurve ? getScopedHistory(w1.id) : [],
      secondCurve: spec.hero.showCurve ? getScopedHistory(w2.id) : [],
      firstLayers: split1.layers,
      firstOthers: split1.others,
      secondLayers: split2.layers,
      secondOthers: split2.others,
    };
  }

  const masthead: ResolvedPageMasthead = {
    title: spec.title,
    subtitle: spec.subtitle ?? null,
    mode: spec.hero.mode,
    scope: spec.hero.scope,
    showCurve: spec.hero.showCurve,
    generatedAt: heroPortfolio.generatedAt,
    totalUsd: heroPortfolio.total,
    debtUsd: heroPortfolio.debt,
    tokensUsd: heroPortfolio.tokens.reduce((s, t) => s + t.value, 0),
    positionsUsd: heroPortfolio.positions.reduce((s, p) => s + p.net, 0),
    chainCount: heroPortfolio.chains.length,
    failedChains: heroPortfolio.failedChains.map((f) => f.name),
    wallets: spec.wallets.map((w) => summariesById.get(w.id)!),
    story: spec.hero.mode === 'story' ? storyData(heroPortfolio) : null,
    compare: compareMasthead,
    curvePoints: heroCurvePoints,
    heroLayers: heroSplit.layers,
    heroOthers: heroSplit.others,
  };

  // 4. Resolve each block payload.
  const blocks = spec.blocks.map((block) =>
    resolveBlock(
      block,
      getScopedPortfolio,
      getScopedHistory,
      walletsById,
      portfoliosById,
      summariesById,
    ),
  );

  return {
    masthead,
    blocks,
    resolvedAt: options.now ?? Date.now(),
  };
}
