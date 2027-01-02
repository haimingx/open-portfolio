import 'server-only';

import { compareWallets } from '@/lib/compare';
import { logoUrl, NATIVE_ID } from '@/lib/constants';
import { getPortfolio as defaultGetPortfolio } from '@/lib/fetch-portfolio';
import { getHistory as defaultGetHistory } from '@/lib/history';
import { splitLayers } from '@/lib/portfolio';
import {
  fetchEnrichedTransfersForWallet as defaultFetchTransfers,
  type FetchEnrichedTransfersResult,
} from '@/lib/portfolio-agent/tools/server/recent-transfers';
import {
  fetchLiveTokenPrice as defaultFetchTokenPrice,
  type FetchLiveTokenPriceResult,
} from '@/lib/portfolio-agent/tools/server/token-price';
import { getChains, getTokenCatalog } from '@/lib/reference';
import { sanitizeSymbol } from '@/lib/sanitize';
import { storyData } from '@/lib/story';
import type { ChainMeta, HistoryPoint, Portfolio } from '@/lib/types';
import { resolveWalletRoute } from '@/lib/wallet-route';
import { combineHistorySeries, combinePortfolioData } from './aggregate';
import {
  applyLensOverrides,
  extractSpecProtocols,
  extractSpecSymbols,
  hasTokenBlocks,
  hasWalletBlocks,
  requiresComparePair,
} from './entities';
import {
  parseLensSearchParams,
  type FolioLensInput,
  type RawSearchParams,
} from './lens-url';
import { resolveBlock } from './resolve-blocks';
import {
  collectHistoryWalletIds,
  fetchHistoryWithBudget,
  fetchSanitizedPortfolios,
} from './resolve-wallets';
import type {
  FolioDisplayMode,
  ResolvedActivityFeedBlock,
  ResolvedActivityTransfer,
  ResolvedFolioLens,
  ResolvedMarketBenchmarkBlock,
  ResolvedMarketBenchmarkItem,
  ResolvedMastheadCompare,
  ResolvedPageMasthead,
  ResolvedPortfolioPageData,
  ResolvedTokenChartBlock,
} from './resolved-types';
import type { PageBlock, PageSpecV1, PageWallet } from './spec';
import { isRawContractSymbol } from './wallet-identity';

const BENCHMARK_SYMBOL_ALIASES: Record<string, readonly string[]> = {
  ETH: ['ETH', 'WETH', 'STETH', 'WSTETH', 'CBETH', 'RETH'],
  BTC: ['BTC', 'WBTC', 'CBBTC', 'TBTC'],
  POL: ['POL', 'MATIC'],
  MATIC: ['MATIC', 'POL'],
};

const BENCHMARK_CHAIN_IDS: Record<string, string> = {
  ETH: 'eth',
  POL: 'matic',
  MATIC: 'matic',
  BNB: 'bsc',
  AVAX: 'avax',
  FTM: 'ftm',
  MNT: 'mnt',
  SOL: 'sol',
  ARB: 'arb',
  OP: 'op',
};

const BENCHMARK_ETH_CATALOG_IDS: Record<string, string> = {
  ETH: NATIVE_ID,
  BTC: '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599',
};

export interface ResolvePageDataOptions {
  getPortfolio?: (address: string) => Promise<Portfolio>;
  getHistory?: (address: string, chains: ChainMeta[], now?: number) => Promise<HistoryPoint[]>;
  getTransfers?: (params: {
    address: string;
    portfolio: Portfolio;
    chain?: string;
    limit: number;
  }) => Promise<FetchEnrichedTransfersResult>;
  getTokenPrice?: (params: {
    query: string;
    includeHistory: boolean;
  }) => Promise<FetchLiveTokenPriceResult>;
  resolveWallet?: (
    raw: string,
  ) => Promise<{ address: string; name: string | null } | null>;
  lens?: ResolvedFolioLens;
  rawLens?: RawSearchParams | FolioLensInput | null;
  historyBudgetMs?: number;
  now?: number;
}

function isFolioLensInput(raw: RawSearchParams | FolioLensInput): raw is FolioLensInput {
  return (
    !(raw instanceof URLSearchParams) &&
    typeof raw === 'object' &&
    raw !== null &&
    Array.isArray((raw as FolioLensInput).addresses) &&
    Array.isArray((raw as FolioLensInput).tokens)
  );
}

/**
 * Resolves URL lens query overrides (?address=, ?vs=, ?token=) into an effective read-time
 * PageSpecV1 without mutating stored specs. Unresolvable ENS/addresses degrade cleanly into
 * an inline lensError while preserving default rendering.
 */
export async function resolveLensForSpec(
  spec: PageSpecV1,
  rawSearchParams?: RawSearchParams | FolioLensInput | null,
  resolveWalletFn: (
    raw: string,
  ) => Promise<{ address: string; name: string | null } | null> = resolveWalletRoute,
): Promise<ResolvedFolioLens> {
  const defaultAddresses = spec.wallets.map((w) => w.ensName ?? w.address);
  const defaultTokens = extractSpecSymbols(spec);

  if (!rawSearchParams) {
    return {
      effectiveSpec: spec,
      isLensOverridden: false,
      isAddressOverridden: false,
      isTokenOverridden: false,
      lensError: null,
      activeAddresses: defaultAddresses,
      activeTokens: defaultTokens,
    };
  }

  const parsed = isFolioLensInput(rawSearchParams)
    ? rawSearchParams
    : parseLensSearchParams(rawSearchParams);

  let lensError: string | null = parsed.error;
  let resolvedWallets: PageWallet[] | undefined;

  if (parsed.addresses.length > 0) {
    const lookups = await Promise.all(
      parsed.addresses.map(async (raw) => ({
        raw,
        route: await resolveWalletFn(raw).catch(() => null),
      })),
    );
    const seen = new Set<string>();
    const valid: PageWallet[] = [];
    for (const item of lookups) {
      if (!item.route) {
        if (!lensError) {
          lensError = `Could not resolve "${item.raw}".`;
        }
        continue;
      }
      const lower = item.route.address.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      valid.push({
        id: `w${valid.length + 1}`,
        address: lower,
        ...(item.route.name ? { ensName: item.route.name } : {}),
      });
    }
    if (valid.length > 0) {
      resolvedWallets = valid;
    }
  }

  const applied = applyLensOverrides(spec, {
    wallets: resolvedWallets,
    tokens: parsed.tokens,
  });

  return {
    effectiveSpec: applied.spec,
    isLensOverridden: applied.isOverridden,
    isAddressOverridden: applied.isAddressOverridden,
    isTokenOverridden: applied.isTokenOverridden,
    lensError,
    activeAddresses: applied.spec.wallets.map((w) => w.ensName ?? w.address),
    activeTokens:
      applied.isTokenOverridden && parsed.tokens.length > 0
        ? parsed.tokens
        : extractSpecSymbols(applied.spec),
  };
}

/**
 * Live-only page data resolver: resolves optional URL lens overrides, skips wallet RPCs
 * entirely when wallets[] is empty (Mode A market / Mode C template), deduplicates wallet
 * & token fetches in parallel, sanitizes untrusted labels, and computes typed render payloads.
 */
export async function resolvePortfolioPageData(
  baseSpec: PageSpecV1,
  options: ResolvePageDataOptions = {},
): Promise<ResolvedPortfolioPageData> {
  const now = options.now ?? Date.now();
  const lens =
    options.lens ??
    (options.rawLens
      ? await resolveLensForSpec(baseSpec, options.rawLens, options.resolveWallet)
      : {
          effectiveSpec: baseSpec,
          isLensOverridden: false,
          isAddressOverridden: false,
          isTokenOverridden: false,
          lensError: null,
          activeAddresses: baseSpec.wallets.map((w) => w.ensName ?? w.address),
          activeTokens: extractSpecSymbols(baseSpec),
        });
  const spec = lens.effectiveSpec;
  const specHasWalletBlocks = hasWalletBlocks(spec);
  const specRequiresCompare = requiresComparePair(spec);
  const specHasTokenBlocks = hasTokenBlocks(spec);
  const specSymbols = extractSpecSymbols(spec);
  const specProtocols = extractSpecProtocols(spec);

  const displayMode: FolioDisplayMode =
    spec.wallets.length === 0
      ? specHasWalletBlocks
        ? 'template-prompt'
        : 'market'
      : spec.hero.mode === 'compare' && spec.wallets.length >= 2
        ? 'compare'
        : 'wallet';

  const getPortfolioFn = options.getPortfolio ?? defaultGetPortfolio;
  const getHistoryFn = options.getHistory ?? defaultGetHistory;
  const getTransfersFn =
    options.getTransfers ??
    ((params: { address: string; portfolio: Portfolio; chain?: string; limit: number }) =>
      defaultFetchTransfers({
        address: params.address,
        portfolio: params.portfolio,
        chain: params.chain,
        limit: params.limit,
      }));
  const getTokenPriceFn =
    options.getTokenPrice ??
    ((params: { query: string; includeHistory: boolean }) =>
      defaultFetchTokenPrice({
        query: params.query,
        includeHistory: params.includeHistory,
      }));

  // 1. Fetch live portfolios ONLY when effective spec has bound wallets (0 RPCs in Mode A / Mode C).
  const { walletsById, portfoliosById, summariesById, portfolios: sanitizedPortfolios } =
    await fetchSanitizedPortfolios(spec.wallets, getPortfolioFn);

  const emptyPortfolio: Portfolio = {
    address: '',
    name: null,
    total: 0,
    debt: 0,
    chains: [],
    tokens: [],
    positions: [],
    failedChains: [],
    generatedAt: now,
  };
  const combinedPortfolio =
    sanitizedPortfolios.length > 0 ? combinePortfolioData(sanitizedPortfolios) : emptyPortfolio;
  const primaryPortfolio = sanitizedPortfolios[0] ?? emptyPortfolio;

  // 2. Selectively fetch 7-day history only when wallets exist and hero/blocks need history.
  const historyWalletIds = collectHistoryWalletIds(spec);
  const historyByAddress = new Map<string, HistoryPoint[]>();

  if (spec.wallets.length > 0 && historyWalletIds.size > 0) {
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
        const portfolio = walletObj ? portfoliosById.get(walletObj.id)! : emptyPortfolio;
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
    if (spec.wallets.length === 0) return [];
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

  // 3. Resolve optional live auxiliary feeds (activity-feed, token-chart, market-benchmark) in parallel.
  const activityFeedByBlockId = new Map<string, ResolvedActivityFeedBlock>();
  const marketBenchmarkByBlockId = new Map<string, ResolvedMarketBenchmarkBlock>();
  const tokenChartByBlockId = new Map<string, ResolvedTokenChartBlock>();

  const activityBlocks =
    spec.wallets.length > 0
      ? spec.blocks.filter(
          (b): b is Extract<PageBlock, { type: 'activity-feed' }> => b.type === 'activity-feed',
        )
      : [];
  const benchmarkBlocks = spec.blocks.filter(
    (b): b is Extract<PageBlock, { type: 'market-benchmark' }> => b.type === 'market-benchmark',
  );
  const tokenChartBlocks = spec.blocks.filter(
    (b): b is Extract<PageBlock, { type: 'token-chart' }> => b.type === 'token-chart',
  );
  const hasMarketQuotes = benchmarkBlocks.length > 0 || tokenChartBlocks.length > 0;

  const baseChainLogos: Record<string, string | null> = {};
  for (const c of combinedPortfolio.chains) {
    const cid = c.id.toLowerCase();
    if (c.logoUrl) baseChainLogos[cid] = c.logoUrl;
  }

  const needsChainsMeta =
    (activityBlocks.length > 0 &&
      activityBlocks.some((b) => b.chain && !baseChainLogos[b.chain.toLowerCase()])) ||
    hasMarketQuotes;

  const [chainsMeta, ethCatalog] =
    needsChainsMeta || hasMarketQuotes
      ? await Promise.all([
          needsChainsMeta ? getChains().catch(() => []) : Promise.resolve([]),
          hasMarketQuotes ? getTokenCatalog('eth').catch(() => null) : Promise.resolve(null),
        ])
      : [[], null];

  for (const c of chainsMeta) {
    const cid = c.id.toLowerCase();
    if (!baseChainLogos[cid]) baseChainLogos[cid] = logoUrl(c.logo_url);
  }

  const portfolioTokenByKey = new Map<string, { symbol: string; logoUrl: string | null }>();
  const portfolioTokenById = new Map<string, { symbol: string; logoUrl: string | null }>();
  const portfolioTokenLogosBySymbol = new Map<string, string>();
  for (const tok of combinedPortfolio.tokens) {
    const idLower = tok.tokenId.toLowerCase();
    const key = `${tok.chain.toLowerCase()}:${idLower}`;
    const cleanSym = isRawContractSymbol(tok.symbol, idLower) ? '' : tok.symbol.trim();
    if (cleanSym || tok.logoUrl) {
      const prevKey = portfolioTokenByKey.get(key);
      portfolioTokenByKey.set(key, {
        symbol: prevKey?.symbol || cleanSym,
        logoUrl: prevKey?.logoUrl ?? tok.logoUrl ?? null,
      });
      const prevId = portfolioTokenById.get(idLower);
      portfolioTokenById.set(idLower, {
        symbol: prevId?.symbol || cleanSym,
        logoUrl: prevId?.logoUrl ?? tok.logoUrl ?? null,
      });
    }
    if (tok.logoUrl && cleanSym) {
      const sym = cleanSym.toUpperCase();
      if (!portfolioTokenLogosBySymbol.has(sym)) {
        portfolioTokenLogosBySymbol.set(sym, tok.logoUrl);
      }
    }
  }

  const resolveBenchmarkLogoFallback = (symbol: string): string | null => {
    const upper = symbol.trim().toUpperCase();
    const ethCatalogId = BENCHMARK_ETH_CATALOG_IDS[upper];
    if (ethCatalogId && ethCatalog?.logos[ethCatalogId]) {
      return ethCatalog.logos[ethCatalogId];
    }
    const candidates = BENCHMARK_SYMBOL_ALIASES[upper] ?? [upper];
    for (const candidate of candidates) {
      const hit = portfolioTokenLogosBySymbol.get(candidate);
      if (hit) return hit;
    }
    const chainId = BENCHMARK_CHAIN_IDS[upper];
    if (chainId && baseChainLogos[chainId]) {
      return baseChainLogos[chainId];
    }
    return null;
  };

  const symbolNeedsHistory = new Map<string, boolean>();
  for (const block of tokenChartBlocks) {
    symbolNeedsHistory.set(block.symbol.toUpperCase(), true);
  }
  for (const block of benchmarkBlocks) {
    for (const sym of block.symbols) {
      const upper = sym.toUpperCase();
      symbolNeedsHistory.set(upper, (symbolNeedsHistory.get(upper) ?? false) || block.includeTrend);
    }
  }
  const tokenQuoteBySymbol = new Map<string, ResolvedMarketBenchmarkItem>();

  await Promise.all([
    ...activityBlocks.map(async (block) => {
      const targetWallets =
        block.walletId === 'all'
          ? spec.wallets
          : spec.wallets.filter((w) => w.id === block.walletId);
      const uniqueTargets = [
        ...new Map(targetWallets.map((w) => [w.address.toLowerCase(), w])).values(),
      ];

      const settled = await Promise.allSettled(
        uniqueTargets.map((w) =>
          getTransfersFn({
            address: w.address,
            portfolio: portfoliosById.get(w.id) ?? combinedPortfolio,
            chain: block.chain,
            limit: Math.min(15, Math.max(block.limit, 10)),
          }),
        ),
      );

      const allChains = new Set<string>();
      const blockChainLogos: Record<string, string | null> = { ...baseChainLogos };
      const collected: ResolvedActivityTransfer[] = [];
      const seenTx = new Set<string>();
      let filteredNoiseCount = 0;
      const errorMsgs: string[] = [];

      for (const result of settled) {
        if (result.status !== 'fulfilled') {
          errorMsgs.push('Recent transfers temporarily unavailable.');
          continue;
        }
        const val = result.value;
        for (const ch of val.chains) allChains.add(ch);
        if (val.chainLogos) {
          for (const [cid, url] of Object.entries(val.chainLogos)) {
            if (url && !blockChainLogos[cid.toLowerCase()]) {
              blockChainLogos[cid.toLowerCase()] = url;
            }
          }
        }
        filteredNoiseCount += val.filteredNoiseCount;
        if (val.errors.length > 0 && val.transfers.length === 0) {
          errorMsgs.push(...val.errors);
        }
        for (const tx of val.transfers) {
          if (block.direction !== 'all' && tx.direction !== block.direction) continue;
          if (
            block.minUsd !== undefined &&
            block.minUsd > 0 &&
            (tx.valueUsd === null || tx.valueUsd < block.minUsd)
          ) {
            continue;
          }
          const dedupeKey = `${tx.chain}:${tx.txHash}:${tx.tokenId}:${tx.direction}`;
          if (seenTx.has(dedupeKey)) continue;
          seenTx.add(dedupeKey);
          const idLower = tx.tokenId.toLowerCase();
          const tokHit =
            portfolioTokenByKey.get(`${tx.chain.toLowerCase()}:${idLower}`) ??
            portfolioTokenById.get(idLower);
          const txHasRealSymbol = !isRawContractSymbol(tx.symbol, tx.tokenId);
          const resolvedSymbol = txHasRealSymbol
            ? tx.symbol!.trim()
            : tokHit?.symbol
              ? sanitizeSymbol(tokHit.symbol, '') || null
              : null;
          const isUnverifiedToken = !resolvedSymbol;
          const fallbackLogo =
            tx.logoUrl ??
            tokHit?.logoUrl ??
            (resolvedSymbol ? portfolioTokenLogosBySymbol.get(resolvedSymbol.toUpperCase()) : undefined) ??
            null;
          collected.push({
            ...tx,
            symbol: resolvedSymbol,
            ...(isUnverifiedToken ? { isUnverifiedToken: true } : { isUnverifiedToken: undefined }),
            ...(fallbackLogo ? { logoUrl: fallbackLogo } : {}),
          });
        }
      }

      collected.sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0));
      const sliced = collected.slice(0, block.limit);
      const actualChains = [
        ...new Set(sliced.map((tx) => tx.chain.toLowerCase()).filter(Boolean)),
      ];

      activityFeedByBlockId.set(block.id, {
        id: block.id,
        type: 'activity-feed',
        ...(block.title ? { title: block.title } : {}),
        span: block.span,
        walletId: block.walletId,
        chainFilter: block.chain?.toLowerCase() ?? null,
        chains: actualChains.length > 0 ? actualChains : [...allChains],
        chainLogos: blockChainLogos,
        direction: block.direction,
        ...(block.minUsd !== undefined ? { minUsd: block.minUsd } : {}),
        filteredNoiseCount,
        transfers: sliced,
        ...(collected.length === 0 && errorMsgs.length > 0 ? { error: errorMsgs[0] } : {}),
      });
    }),

    ...[...symbolNeedsHistory.entries()].map(async ([sym, includeHistory]) => {
      try {
        const res = await getTokenPriceFn({ query: sym, includeHistory });
        if (res.ok) {
          const payload = res.payload;
          const points7d = (payload.history7d?.points ?? [])
            .filter((pt) => typeof pt.close === 'number' && Number.isFinite(pt.close))
            .map((pt) => ({ time: pt.time, value: pt.close }));
          const resolvedLogo =
            payload.logoUrl || resolveBenchmarkLogoFallback(payload.symbol || sym);
          tokenQuoteBySymbol.set(sym, {
            symbol: payload.symbol,
            name: payload.name,
            logoUrl: resolvedLogo,
            source: payload.source,
            chainName: payload.chainName,
            priceUsd: payload.priceUsd,
            price24hAgoUsd: payload.price24hAgoUsd,
            change24hUsd: payload.change24hUsd,
            change24hPct: payload.change24hPct,
            updatedAt: payload.updatedAt,
            highUsd: payload.history7d?.highUsd ?? null,
            lowUsd: payload.history7d?.lowUsd ?? null,
            points7d,
          });
          return;
        }
      } catch {
        // Fall through to unavailable quote item.
      }
      tokenQuoteBySymbol.set(sym, {
        symbol: sym,
        name: sym,
        logoUrl: resolveBenchmarkLogoFallback(sym),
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
      });
    }),
  ]);

  for (const block of tokenChartBlocks) {
    const quote = tokenQuoteBySymbol.get(block.symbol.toUpperCase());
    if (quote) {
      tokenChartByBlockId.set(block.id, {
        id: block.id,
        type: 'token-chart',
        ...(block.title ? { title: block.title } : {}),
        span: block.span,
        ...quote,
      });
    }
  }

  for (const block of benchmarkBlocks) {
    const items: ResolvedMarketBenchmarkItem[] = block.symbols.map((sym) => {
      const hit = tokenQuoteBySymbol.get(sym.toUpperCase());
      if (hit) return hit;
      return {
        symbol: sym,
        name: sym,
        logoUrl: resolveBenchmarkLogoFallback(sym),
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
      };
    });
    marketBenchmarkByBlockId.set(block.id, {
      id: block.id,
      type: 'market-benchmark',
      ...(block.title ? { title: block.title } : {}),
      span: block.span,
      includeTrend: block.includeTrend,
      items,
    });
  }

  // 4. Build masthead payload (after market quotes so Mode A can expose primaryToken).
  const heroPortfolio =
    spec.hero.scope === 'primary' ? primaryPortfolio : combinedPortfolio;
  const heroSplit = splitLayers(heroPortfolio.chains);
  const heroCurvePoints =
    spec.wallets.length > 0 && spec.hero.showCurve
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

  let primaryToken: ResolvedTokenChartBlock | ResolvedMarketBenchmarkItem | null = null;
  if (displayMode === 'market') {
    if (tokenChartBlocks.length > 0) {
      primaryToken = tokenChartByBlockId.get(tokenChartBlocks[0].id) ?? null;
    } else if (benchmarkBlocks.length > 0) {
      const firstBench = marketBenchmarkByBlockId.get(benchmarkBlocks[0].id);
      if (firstBench && firstBench.items.length === 1) {
        primaryToken = firstBench.items[0];
      }
    }
  }

  const masthead: ResolvedPageMasthead = {
    title: spec.title,
    subtitle: spec.subtitle ?? null,
    mode: spec.hero.mode,
    scope: spec.hero.scope,
    showCurve: spec.wallets.length > 0 ? spec.hero.showCurve : false,
    displayMode,
    isLensOverridden: lens.isLensOverridden,
    isAddressOverridden: lens.isAddressOverridden,
    isTokenOverridden: lens.isTokenOverridden,
    lensError: lens.lensError,
    activeAddresses: lens.activeAddresses,
    activeTokens: lens.activeTokens,
    defaultWallets: baseSpec.wallets,
    defaultTokens: extractSpecSymbols(baseSpec),
    hasWalletBlocks: specHasWalletBlocks,
    requiresComparePair: specRequiresCompare,
    hasTokenBlocks: specHasTokenBlocks,
    primaryToken,
    marketSymbols: specSymbols,
    scopedProtocols: specProtocols,
    generatedAt: heroPortfolio.generatedAt,
    totalUsd: heroPortfolio.total,
    debtUsd: heroPortfolio.debt,
    tokensUsd: heroPortfolio.tokens.reduce((s, t) => s + t.value, 0),
    positionsUsd: heroPortfolio.positions.reduce((s, p) => s + p.net, 0),
    chainCount: heroPortfolio.chains.length,
    failedChains: heroPortfolio.failedChains.map((f) => f.name),
    wallets: spec.wallets.map((w) => summariesById.get(w.id)!),
    story: spec.wallets.length > 0 && spec.hero.mode === 'story' ? storyData(heroPortfolio) : null,
    compare: compareMasthead,
    curvePoints: heroCurvePoints,
    heroLayers: heroSplit.layers,
    heroOthers: heroSplit.others,
  };

  // 5. Resolve each block payload in spec order.
  const blockCtx = {
    spec,
    now,
    getScopedPortfolio,
    getScopedHistory,
    walletsById,
    portfoliosById,
    summariesById,
    activityFeedByBlockId,
    marketBenchmarkByBlockId,
    tokenChartByBlockId,
  };
  const blocks = spec.blocks.map((block) => resolveBlock(block, blockCtx));

  return {
    masthead,
    blocks,
    resolvedAt: now,
  };
}
