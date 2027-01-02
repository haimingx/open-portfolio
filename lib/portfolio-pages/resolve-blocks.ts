import 'server-only';

import { compareWallets } from '@/lib/compare';
import {
  analyzePortfolioRisks,
  groupTokens,
  healthLevel,
  splitLayers,
  type Others,
} from '@/lib/portfolio';
import { sanitizeSymbol } from '@/lib/sanitize';
import { storyData } from '@/lib/story';
import type { ChainTotal, HistoryPoint, Portfolio } from '@/lib/types';
import { queryPortfolioHoldings, summarizeHistoryPoints } from './aggregate';
import { BLOCK_META } from './block-meta';
import {
  ASSET_CATEGORY_LABELS,
  classifyTokenHolding,
  matchesScopedProtocols,
} from './classify';
import type { PageBlockType } from './constants';
import { isWalletBlockType } from './entities';
import {
  evaluateScopedMetric,
  normalizeKpiItem,
  resolveWatchlistRule,
} from './resolve-metrics';
import type {
  ResolvedActivityFeedBlock,
  ResolvedAllocationBreakdownBlock,
  ResolvedAllocationItem,
  ResolvedCompareSide,
  ResolvedMarketBenchmarkBlock,
  ResolvedPageBlock,
  ResolvedTemplatePlaceholderBlock,
  ResolvedTokenChartBlock,
  ResolvedWalletSummary,
} from './resolved-types';
import type { AllocationBreakdownBlock, PageBlock, PageSpecV1, PageWallet } from './spec';

export interface BlockResolveContext {
  spec: PageSpecV1;
  now: number;
  getScopedPortfolio: (walletId: string) => Portfolio;
  getScopedHistory: (walletId: string) => HistoryPoint[];
  walletsById: Map<string, PageWallet>;
  portfoliosById: Map<string, Portfolio>;
  summariesById: Map<string, ResolvedWalletSummary>;
  activityFeedByBlockId: Map<string, ResolvedActivityFeedBlock>;
  marketBenchmarkByBlockId: Map<string, ResolvedMarketBenchmarkBlock>;
  tokenChartByBlockId: Map<string, ResolvedTokenChartBlock>;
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

function resolveAllocationBreakdown(
  block: AllocationBreakdownBlock,
  ctx: BlockResolveContext,
): ResolvedAllocationBreakdownBlock {
  const { spec, getScopedPortfolio, portfoliosById, summariesById } = ctx;
  const chainFilter = block.chain?.toLowerCase() ?? null;
  const scopedProtocols = block.protocols ?? [];
  const includeTokens =
    (block.kind === 'all' || block.kind === 'tokens') && scopedProtocols.length === 0;
  const includePositions = block.kind === 'all' || block.kind === 'positions';
  const matchPos = (pos: { chain: string; protocol: string; net: number }) =>
    (!chainFilter || pos.chain === chainFilter) &&
    (scopedProtocols.length === 0 || matchesScopedProtocols(pos.protocol, scopedProtocols)) &&
    pos.net > 0;

  const bucketMap = new Map<
    string,
    { id: string; label: string; valueUsd: number; itemCount: number; logoUrl: string | null }
  >();

  const addBucket = (
    id: string,
    label: string,
    valueUsd: number,
    itemCount = 1,
    logoUrl: string | null = null,
  ) => {
    if (!Number.isFinite(valueUsd) || valueUsd <= 0) return;
    const prev = bucketMap.get(id);
    if (prev) {
      prev.valueUsd += valueUsd;
      prev.itemCount += itemCount;
      if (!prev.logoUrl && logoUrl) prev.logoUrl = logoUrl;
    } else {
      bucketMap.set(id, { id, label, valueUsd, itemCount, logoUrl });
    }
  };

  if (block.groupBy === 'wallet') {
    const targetWallets =
      block.walletId === 'all'
        ? spec.wallets
        : spec.wallets.filter((w) => w.id === block.walletId);
    for (const w of targetWallets) {
      const p = portfoliosById.get(w.id);
      const summary = summariesById.get(w.id);
      if (!p || !summary) continue;
      const tokens = includeTokens
        ? p.tokens.filter((t) => (!chainFilter || t.chain === chainFilter) && t.value > 0)
        : [];
      const positions = includePositions ? p.positions.filter(matchPos) : [];
      const val =
        tokens.reduce((s, t) => s + t.value, 0) + positions.reduce((s, pos) => s + pos.net, 0);
      addBucket(w.id, summary.displayLabel, val, tokens.length + positions.length);
    }
  } else {
    const p = getScopedPortfolio(block.walletId);
    const tokens = includeTokens
      ? p.tokens.filter((t) => (!chainFilter || t.chain === chainFilter) && t.value > 0)
      : [];
    const positions = includePositions ? p.positions.filter(matchPos) : [];

    if (block.groupBy === 'chain') {
      const metaById = new Map(p.chains.map((c) => [c.id, c]));
      for (const t of tokens) {
        const meta = metaById.get(t.chain);
        addBucket(t.chain, meta?.name ?? t.chain, t.value, 1, meta?.logoUrl ?? null);
      }
      for (const pos of positions) {
        const meta = metaById.get(pos.chain);
        addBucket(pos.chain, meta?.name ?? pos.chain, pos.net, 1, meta?.logoUrl ?? null);
      }
    } else if (block.groupBy === 'asset') {
      const grouped = groupTokens(tokens, true);
      for (const g of grouped) {
        addBucket(
          `tok:${g.symbol.toUpperCase()}`,
          sanitizeSymbol(g.symbol),
          g.value,
          g.holdings.length,
          g.logoUrl,
        );
      }
      for (const pos of positions) {
        addBucket(
          `pos:${pos.protocol.toLowerCase()}`,
          `${pos.protocol} (${pos.kind})`,
          pos.net,
          1,
          pos.protocolLogoUrl,
        );
      }
    } else if (block.groupBy === 'category') {
      for (const t of tokens) {
        const cat = classifyTokenHolding(t);
        addBucket(cat, ASSET_CATEGORY_LABELS[cat], t.value, 1);
      }
      for (const pos of positions) {
        addBucket('defi', ASSET_CATEGORY_LABELS.defi, pos.net, 1);
      }
    } else if (block.groupBy === 'protocol') {
      for (const pos of positions) {
        const key = pos.protocol.trim().toLowerCase() || 'protocol';
        addBucket(`proto:${key}`, pos.protocol, pos.net, 1, pos.protocolLogoUrl);
      }
      if (includeTokens && tokens.length > 0) {
        const walletTokensTotal = tokens.reduce((s, t) => s + t.value, 0);
        addBucket('wallet-tokens', 'Wallet Tokens', walletTokensTotal, tokens.length);
      }
    }
  }

  const sorted = [...bucketMap.values()].sort((a, b) => b.valueUsd - a.valueUsd);
  const totalUsd = sorted.reduce((sum, item) => sum + item.valueUsd, 0);
  const share = (val: number) => (totalUsd > 0 ? Number(((val / totalUsd) * 100).toFixed(1)) : 0);

  let items: ResolvedAllocationItem[];
  if (sorted.length > block.topN) {
    const head = sorted.slice(0, block.topN - 1);
    const tail = sorted.slice(block.topN - 1);
    const tailUsd = tail.reduce((s, x) => s + x.valueUsd, 0);
    const tailCount = tail.reduce((s, x) => s + x.itemCount, 0);
    items = [
      ...head.map((x) => ({
        id: x.id,
        label: x.label,
        valueUsd: Number(x.valueUsd.toFixed(2)),
        sharePct: share(x.valueUsd),
        itemCount: x.itemCount,
        ...(x.logoUrl ? { logoUrl: x.logoUrl } : {}),
      })),
      {
        id: 'other-rollup',
        label: `Other (${tail.length})`,
        valueUsd: Number(tailUsd.toFixed(2)),
        sharePct: share(tailUsd),
        itemCount: tailCount,
        isOther: true,
      },
    ];
  } else {
    items = sorted.map((x) => ({
      id: x.id,
      label: x.label,
      valueUsd: Number(x.valueUsd.toFixed(2)),
      sharePct: share(x.valueUsd),
      itemCount: x.itemCount,
      ...(x.logoUrl ? { logoUrl: x.logoUrl } : {}),
    }));
  }

  return {
    id: block.id,
    type: 'allocation-breakdown',
    ...(block.title ? { title: block.title } : {}),
    span: block.span,
    walletId: block.walletId,
    groupBy: block.groupBy,
    display: block.display,
    kind: block.kind,
    chainFilter,
    totalUsd: Number(totalUsd.toFixed(2)),
    items,
  };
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
    debtRatioPct:
      portfolio.total > 0 ? Number(((portfolio.debt / portfolio.total) * 100).toFixed(1)) : 0,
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

function templatePlaceholderDescription(block: PageBlock): string {
  if (block.type === 'allocation-breakdown') {
    return `Live allocation grouped by ${block.groupBy} renders once a wallet is entered.`;
  }
  if (block.type === 'watchlist-rules') {
    return `${block.rules.length} live policy guardrail${block.rules.length === 1 ? '' : 's'} ready to evaluate against any wallet.`;
  }
  return BLOCK_META[block.type].placeholderHint;
}

function buildTemplatePlaceholder(
  block: PageBlock,
  descriptionOverride?: string,
): ResolvedTemplatePlaceholderBlock {
  const span = 'span' in block ? block.span : undefined;
  return {
    id: block.id,
    type: 'template-placeholder',
    originalType: block.type,
    ...(block.title ? { title: block.title } : {}),
    ...(span ? { span } : {}),
    description: descriptionOverride ?? templatePlaceholderDescription(block),
  };
}

type BlockResolverMap = {
  [K in PageBlockType]: (
    block: Extract<PageBlock, { type: K }>,
    ctx: BlockResolveContext,
  ) => ResolvedPageBlock;
};

export const BLOCK_RESOLVERS: BlockResolverMap = {
  'kpi-strip': (block, ctx) => ({
    id: block.id,
    type: 'kpi-strip',
    ...(block.title ? { title: block.title } : {}),
    span: block.span,
    walletId: block.walletId,
    items: block.metrics.map((rawItem, idx) => {
      const item = normalizeKpiItem(rawItem);
      const targetWallet = item.walletId ?? block.walletId;
      const p = ctx.getScopedPortfolio(targetWallet);
      const history =
        item.metric === 'seven_day_change_pct' ? ctx.getScopedHistory(targetWallet) : [];
      const evaluated = evaluateScopedMetric(item, p, history, ctx.now);
      return {
        key: `${item.metric}-${idx}`,
        metric: evaluated.metric,
        label: evaluated.label,
        formatted: evaluated.formatted,
        ...(evaluated.sublabel ? { sublabel: evaluated.sublabel } : {}),
        ...(evaluated.tone ? { tone: evaluated.tone } : {}),
      };
    }),
  }),

  'chain-strata': (block, ctx) => {
    const p = ctx.getScopedPortfolio(block.walletId);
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
  },

  'trend-chart': (block, ctx) => {
    const points = ctx.getScopedHistory(block.walletId);
    return {
      id: block.id,
      type: 'trend-chart',
      ...(block.title ? { title: block.title } : {}),
      span: block.span,
      walletId: block.walletId,
      points,
      summary: summarizeHistoryPoints(points),
    };
  },

  'holdings-table': (block, ctx) => {
    const p = ctx.getScopedPortfolio(block.walletId);
    const queried = queryPortfolioHoldings(p, {
      kind: block.kind,
      chain: block.chain,
      symbol: block.symbol,
      protocols: block.protocols,
      category: block.category,
      excludeSymbols: block.excludeSymbols,
      sortBy: block.sortBy,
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
  },

  'defi-risk': (block, ctx) => {
    const p = ctx.getScopedPortfolio(block.walletId);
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
  },

  'wallet-compare': (block, ctx) => {
    const wA = ctx.walletsById.get(block.firstWalletId);
    const wB = ctx.walletsById.get(block.secondWalletId);
    const pA = ctx.portfoliosById.get(block.firstWalletId);
    const pB = ctx.portfoliosById.get(block.secondWalletId);
    const sA = ctx.summariesById.get(block.firstWalletId);
    const sB = ctx.summariesById.get(block.secondWalletId);
    if (!wA || !wB || !pA || !pB || !sA || !sB) {
      return buildTemplatePlaceholder(
        block,
        'Enter a second wallet address or ENS name above to compare side by side.',
      );
    }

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
  },

  narrative: (block) => ({
    id: block.id,
    type: 'narrative',
    ...(block.title ? { title: block.title } : {}),
    span: block.span,
    tone: block.tone,
    markdown: block.markdown,
  }),

  'allocation-breakdown': (block, ctx) => resolveAllocationBreakdown(block, ctx),

  'watchlist-rules': (block, ctx) => {
    const rules = block.rules.map((rule) =>
      resolveWatchlistRule(rule, ctx.getScopedPortfolio, ctx.getScopedHistory, ctx.now),
    );
    const passCount = rules.filter((r) => r.status === 'pass').length;
    const alertCount = rules.filter((r) => r.status === 'warn' || r.status === 'critical').length;
    return {
      id: block.id,
      type: 'watchlist-rules',
      ...(block.title ? { title: block.title } : {}),
      span: block.span,
      rules,
      passCount,
      alertCount,
    };
  },

  'activity-feed': (block, ctx) =>
    ctx.activityFeedByBlockId.get(block.id) ?? {
      id: block.id,
      type: 'activity-feed',
      ...(block.title ? { title: block.title } : {}),
      span: block.span,
      walletId: block.walletId,
      chainFilter: block.chain?.toLowerCase() ?? null,
      chains: [],
      chainLogos: {},
      direction: block.direction,
      ...(block.minUsd !== undefined ? { minUsd: block.minUsd } : {}),
      filteredNoiseCount: 0,
      transfers: [],
    },

  'market-benchmark': (block, ctx) =>
    ctx.marketBenchmarkByBlockId.get(block.id) ?? {
      id: block.id,
      type: 'market-benchmark',
      ...(block.title ? { title: block.title } : {}),
      span: block.span,
      includeTrend: block.includeTrend,
      items: [],
    },

  'token-chart': (block, ctx) =>
    ctx.tokenChartByBlockId.get(block.id) ?? {
      id: block.id,
      type: 'token-chart',
      ...(block.title ? { title: block.title } : {}),
      span: block.span,
      symbol: block.symbol,
      name: block.symbol,
      logoUrl: null,
      source: null,
      chainName: null,
      priceUsd: null,
      price24hAgoUsd: null,
      change24hUsd: null,
      change24hPct: null,
      updatedAt: null,
      highUsd: null,
      lowUsd: null,
      points7d: [],
      unavailable: true,
    },
};

export function resolveBlock(block: PageBlock, ctx: BlockResolveContext): ResolvedPageBlock {
  if (ctx.spec.wallets.length === 0 && isWalletBlockType(block.type)) {
    return buildTemplatePlaceholder(block);
  }
  const resolver = BLOCK_RESOLVERS[block.type] as (
    b: PageBlock,
    c: BlockResolveContext,
  ) => ResolvedPageBlock;
  return resolver(block, ctx);
}
