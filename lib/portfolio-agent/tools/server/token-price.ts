import 'server-only';

import { z } from 'zod';
import { defineServerTool } from '@/lib/agent-core';
import {
  getCexDailyKlines,
  getCexHourlyKlines,
  getCexPairRates,
  getOnchainTokenDetail,
  getOnchainTokenHistoryPrice,
  getOnchainTokenPrices,
  type CexDailyKline,
  type OnchainTokenDetail,
} from '@/lib/chaintable';
import { NATIVE_ID } from '@/lib/constants';
import { getCoverage, searchTokens } from '@/lib/coverage';
import { getPortfolio } from '@/lib/fetch-portfolio';
import { groupTokens } from '@/lib/portfolio';
import { getChains, getTokenCatalog } from '@/lib/reference';
import type { PortfolioPageContext } from '../../context';
import { ChainParamSchema, sanitizeSymbol, sanitizeUntrustedLabel } from './shared';

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

const CANONICAL_NATIVE_BY_SYMBOL: Record<string, { chain: string; chainName: string; name: string }> = {
  ETH: { chain: 'eth', chainName: 'Ethereum', name: 'Ether' },
  BNB: { chain: 'bsc', chainName: 'BNB Chain', name: 'BNB' },
  POL: { chain: 'matic', chainName: 'Polygon', name: 'POL' },
  MATIC: { chain: 'matic', chainName: 'Polygon', name: 'POL' },
  AVAX: { chain: 'avax', chainName: 'Avalanche', name: 'Avalanche' },
  FTM: { chain: 'ftm', chainName: 'Fantom', name: 'Fantom' },
  XDAI: { chain: 'xdai', chainName: 'Gnosis', name: 'xDAI' },
  MNT: { chain: 'mnt', chainName: 'Mantle', name: 'Mantle' },
};

const ETH_NATIVE_CHAINS = new Set(['eth', 'arb', 'base', 'op', 'linea', 'era', 'scrl', 'blast', 'zora']);

const CHAIN_DISPLAY_FALLBACKS: Record<string, string> = {
  eth: 'Ethereum',
  base: 'Base',
  arb: 'Arbitrum',
  op: 'OP',
  bsc: 'BNB Chain',
  matic: 'Polygon',
  avax: 'Avalanche',
  ftm: 'Fantom',
  xdai: 'Gnosis',
  mnt: 'Mantle',
  linea: 'Linea',
  era: 'zkSync Era',
  scrl: 'Scroll',
  blast: 'Blast',
  zora: 'Zora',
};

const CHAIN_PRIORITY = ['eth', 'base', 'arb', 'op', 'bsc', 'matic', 'avax'];
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const ROLLING_24H_TOLERANCE_MS = 6 * HOUR_MS;

async function resolveChainDisplayName(chainId: string): Promise<string> {
  const key = chainId.trim().toLowerCase();
  const chains = await getChains().catch(() => []);
  const matched = chains.find((c) => c.id.toLowerCase() === key);
  if (matched?.name) return matched.name;
  return CHAIN_DISPLAY_FALLBACKS[key] ?? key.toUpperCase();
}

// Canonical EVM token proxies for major native & CEX-only symbols so ETH / BTC / SOL / DOGE / XRP always display real logos.
const CEX_LOGO_PROXIES: Record<string, { chain: string; tokenId: string }> = {
  ETH: { chain: 'eth', tokenId: NATIVE_ID },
  BTC: { chain: 'eth', tokenId: '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599' },
  SOL: { chain: 'eth', tokenId: '0xd31a59c85ae9d8edefec411d448f90841571b89c' },
  DOGE: { chain: 'bsc', tokenId: '0xba2ae424d960c26247dd6c32edc70b295c744c43' },
  XRP: { chain: 'bsc', tokenId: '0x1d2f0da169ceb9fc7b3144628db156f3f6c60dbe' },
};

const DETAIL_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const DETAIL_CACHE_MAX = 500;

interface CachedTokenDetail {
  expiresAt: number;
  value: OnchainTokenDetail;
}

const tokenDetailCache = new Map<string, CachedTokenDetail>();

export function clearTokenDetailCacheForTesting(): void {
  tokenDetailCache.clear();
}

async function getCachedTokenDetail(
  chain: string,
  tokenId: string,
): Promise<OnchainTokenDetail | null> {
  const key = `${chain.toLowerCase()}:${tokenId.toLowerCase()}`;
  const now = Date.now();
  const cached = tokenDetailCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }
  try {
    const value = await getOnchainTokenDetail(chain, tokenId);
    // Never cache transient errors or null misses so lookups recover immediately.
    if (!value) return null;
    if (tokenDetailCache.size >= DETAIL_CACHE_MAX) {
      const oldestKey = tokenDetailCache.keys().next().value;
      if (oldestKey !== undefined) tokenDetailCache.delete(oldestKey);
    }
    tokenDetailCache.set(key, { expiresAt: now + DETAIL_CACHE_TTL_MS, value });
    return value;
  } catch {
    return null;
  }
}

const inputSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .describe('Token symbol (e.g. ETH, BTC, SOL, USDC, UNI) or 0x contract address'),
  chain: ChainParamSchema.describe(
    'Optional chain id (e.g. eth, arb, base, bsc, op, matic) when querying a contract or chain-specific token',
  ),
  includeHistory: z
    .boolean()
    .optional()
    .default(false)
    .describe('Set true only when the user asks for 7-day trend, high/low range, or trading volume'),
});

export interface WalletHoldingSnippet {
  amount: number;
  valueUsd: number;
  chains: string[];
}

export interface TokenPricePayload {
  symbol: string;
  name: string;
  chain: string | null;
  chainName: string | null;
  tokenId: string | null;
  logoUrl: string | null;
  source: 'market' | 'cex';
  priceUsd: number;
  price24hAgoUsd: number | null;
  change24hUsd: number | null;
  change24hPct: number | null;
  updatedAt: string | null;
  exchanges?: string[];
  history7d?: {
    highUsd: number;
    lowUsd: number;
    volume24h: number | null;
    points: Array<{ time: string; close: number }>;
  };
  walletHolding?: WalletHoldingSnippet | null;
}

function toTokenPriceLlmView(payload: TokenPricePayload): Record<string, unknown> {
  const { logoUrl: _logoUrl, history7d, ...rest } = payload;
  void _logoUrl;
  return {
    ...rest,
    ...(history7d
      ? {
          history7d: {
            highUsd: history7d.highUsd,
            lowUsd: history7d.lowUsd,
            volume24h: history7d.volume24h,
          },
        }
      : {}),
  };
}

function summarizeKlines(klines: CexDailyKline[]): TokenPricePayload['history7d'] | undefined {
  if (!klines.length) return undefined;
  const chronological = [...klines].reverse();
  const highs = chronological.map((k) => k.high);
  const lows = chronological.map((k) => k.low);
  return {
    highUsd: Math.max(...highs),
    lowUsd: Math.min(...lows),
    volume24h: klines[0]?.volume ? Number(klines[0].volume.toFixed(2)) : null,
    points: chronological.map((k) => ({ time: k.openTimeAt, close: k.close })),
  };
}

function computeDelta(priceUsd: number, price24hAgoUsd: number | null) {
  if (price24hAgoUsd === null || price24hAgoUsd <= 0) {
    return { change24hUsd: null, change24hPct: null };
  }
  const change24hUsd = priceUsd - price24hAgoUsd;
  const change24hPct = (change24hUsd / price24hAgoUsd) * 100;
  return {
    change24hUsd: Number(change24hUsd.toPrecision(6)),
    change24hPct: Number(change24hPct.toFixed(2)),
  };
}

/**
 * Finds the CEX reference price closest to 24 hours ago (within 18h-30h), preferring 1h klines
 * so UTC-midnight queries never misreport a few-minute UTC-day delta as a 24h change.
 */
export function findRolling24hReferencePrice(
  hourlyKlines: readonly CexDailyKline[],
  dailyKlines: readonly CexDailyKline[],
  nowMs: number = Date.now(),
): number | null {
  const targetMs = nowMs - DAY_MS;

  const pickClosest = (
    bars: readonly CexDailyKline[],
    barDurationMs: number,
  ): number | null => {
    let bestPrice: number | null = null;
    let bestDistance = Infinity;

    for (const bar of bars) {
      const openMs = Date.parse(bar.openTimeAt);
      if (!Number.isFinite(openMs)) continue;

      const candidates: Array<[number, number]> = [
        [openMs, bar.open],
        [openMs + barDurationMs, bar.close],
      ];
      for (const [ts, price] of candidates) {
        if (!Number.isFinite(price) || price <= 0) continue;
        // Never select a future candle boundary as a historical reference.
        if (ts > nowMs) continue;
        const dist = Math.abs(ts - targetMs);
        if (dist <= ROLLING_24H_TOLERANCE_MS && dist < bestDistance) {
          bestDistance = dist;
          bestPrice = price;
        }
      }
    }

    return bestPrice;
  };

  return pickClosest(hourlyKlines, HOUR_MS) ?? pickClosest(dailyKlines, DAY_MS);
}

async function resolveWalletHolding(
  ctx: PortfolioPageContext | undefined,
  symbol: string,
  tokenId: string | null,
): Promise<{ holding: WalletHoldingSnippet | null; logoUrl: string | null }> {
  const addr = ctx?.wallet?.address;
  if (!addr) return { holding: null, logoUrl: null };
  try {
    const portfolio = await getPortfolio(addr);
    const symUpper = symbol.toUpperCase();
    const matched = portfolio.tokens.filter(
      (t) =>
        t.symbol.toUpperCase() === symUpper ||
        (tokenId && tokenId !== NATIVE_ID && t.tokenId.toLowerCase() === tokenId.toLowerCase()),
    );
    const tokenLogo = matched.find((t) => t.logoUrl)?.logoUrl ?? null;
    if (!matched.length) return { holding: null, logoUrl: tokenLogo };
    const grouped = groupTokens(matched, true);
    const amount = grouped.reduce((sum, g) => sum + g.amount, 0);
    const valueUsd = grouped.reduce((sum, g) => sum + g.value, 0);
    const chains = [...new Set(matched.map((t) => t.chain))];
    if (amount <= 0) return { holding: null, logoUrl: tokenLogo };
    return {
      holding: {
        amount: Number(amount.toPrecision(6)),
        valueUsd: Number(valueUsd.toFixed(2)),
        chains,
      },
      logoUrl: tokenLogo,
    };
  } catch {
    return { holding: null, logoUrl: null };
  }
}

async function resolveCexLogoUrl(symbol: string): Promise<string | null> {
  const upper = symbol.toUpperCase();
  const proxy = CEX_LOGO_PROXIES[upper];
  if (proxy) {
    const catalog = await getTokenCatalog(proxy.chain).catch(() => null);
    const catalogLogo = catalog?.logos[proxy.tokenId.toLowerCase()];
    if (catalogLogo) return catalogLogo;
    const detail = await getCachedTokenDetail(proxy.chain, proxy.tokenId);
    if (detail?.logoUrl) return detail.logoUrl;
  }
  const coverage = await getCoverage().catch(() => null);
  if (!coverage) return null;
  const { matches } = searchTokens(coverage.tokens, upper, 10);
  const exact = matches.find((m) => m.symbol.toUpperCase() === upper && m.logoUrl);
  if (exact?.logoUrl) return exact.logoUrl;
  const nativeChainMatch = coverage.chains.find(
    (c) => c.nativeSymbol.toUpperCase() === upper && c.logoUrl,
  );
  return nativeChainMatch?.logoUrl ?? null;
}

export type FetchLiveTokenPriceResult =
  | { ok: true; payload: TokenPricePayload }
  | { ok: false; error: string; chain?: string };

export async function fetchLiveTokenPrice(params: {
  query: string;
  chain?: string;
  includeHistory?: boolean;
  pageContext?: PortfolioPageContext;
}): Promise<FetchLiveTokenPriceResult> {
  const rawQuery = params.query.trim();
  const includeHistory = Boolean(params.includeHistory);
  const nowSec = Math.floor(Date.now() / 1000);
  const ts24h = nowSec - 86_400;
  const activeChain =
    params.pageContext?.view?.chain && params.pageContext.view.chain !== 'other'
      ? params.pageContext.view.chain.toLowerCase()
      : undefined;
  const preferredChain = params.chain?.trim().toLowerCase() || activeChain;

  // 1. Contract address lookup (0x...)
  if (ADDRESS_RE.test(rawQuery)) {
    const targetChain = preferredChain || 'eth';
    const tokenId = rawQuery.toLowerCase();
    const [detail, prices, hist, targetChainName] = await Promise.all([
      getCachedTokenDetail(targetChain, tokenId),
      getOnchainTokenPrices(targetChain, [tokenId]).catch(() => new Map()),
      getOnchainTokenHistoryPrice(targetChain, tokenId, ts24h).catch(() => ({ priceUsd: null })),
      resolveChainDisplayName(targetChain),
    ]);

    const spotHit = prices.get(tokenId);
    const priceUsd = spotHit?.priceUsd ?? detail?.priceUsd ?? null;
    const updatedAt = spotHit?.timeAt || null;

    if (priceUsd === null) {
      return {
        ok: false,
        chain: targetChain,
        error: `No live USD price found for contract ${tokenId} on ${targetChain}.`,
      };
    }

    const symbol = sanitizeSymbol(detail?.symbol, tokenId.slice(0, 8));
    const safeName = sanitizeUntrustedLabel(detail?.name, 48) || symbol;
    const { change24hUsd, change24hPct } = computeDelta(priceUsd, hist.priceUsd);
    const [history7d, walletInfo] = await Promise.all([
      includeHistory
        ? getCexDailyKlines(symbol, 7).then(summarizeKlines).catch(() => undefined)
        : Promise.resolve(undefined),
      resolveWalletHolding(params.pageContext, symbol, tokenId),
    ]);

    return {
      ok: true,
      payload: {
        symbol,
        name: safeName,
        chain: targetChain,
        chainName: targetChainName,
        tokenId,
        logoUrl: detail?.logoUrl ?? walletInfo.logoUrl ?? null,
        source: 'market',
        priceUsd,
        price24hAgoUsd: hist.priceUsd,
        change24hUsd,
        change24hPct,
        updatedAt: updatedAt ?? new Date().toISOString(),
        ...(history7d ? { history7d } : {}),
        ...(walletInfo.holding ? { walletHolding: walletInfo.holding } : {}),
      },
    };
  }

  // 2. Symbol resolution (canonical native -> allowlist catalog -> CEX fallback)
  const symbol = rawQuery.replace(/^\$/, '').toUpperCase();
  let matchedChain: string | null = null;
  let matchedChainName: string | null = null;
  let matchedTokenId: string | null = null;
  let matchedName = symbol;
  let matchedLogoUrl: string | null = null;

  const canonicalNative = CANONICAL_NATIVE_BY_SYMBOL[symbol];
  if (canonicalNative) {
    if (symbol === 'ETH' && preferredChain && ETH_NATIVE_CHAINS.has(preferredChain)) {
      matchedChain = preferredChain;
      matchedChainName = await resolveChainDisplayName(preferredChain);
    } else if (!params.chain || params.chain.toLowerCase() === canonicalNative.chain) {
      matchedChain = canonicalNative.chain;
      matchedChainName = canonicalNative.chainName;
    }
    if (matchedChain) {
      matchedTokenId = NATIVE_ID;
      matchedName = canonicalNative.name;
      const nativeCatalog = await getTokenCatalog(matchedChain).catch(() => null);
      matchedLogoUrl = nativeCatalog?.logos[NATIVE_ID] ?? null;
    }
  }

  if (!matchedChain) {
    const coverage = await getCoverage().catch(() => null);
    if (coverage) {
      const { matches } = searchTokens(coverage.tokens, symbol, 25);
      const exact = matches.filter((m) => m.symbol.toUpperCase() === symbol);
      if (exact.length > 0) {
        exact.sort((a, b) => {
          if (preferredChain) {
            const aPref = a.chain === preferredChain ? 1 : 0;
            const bPref = b.chain === preferredChain ? 1 : 0;
            if (aPref !== bPref) return bPref - aPref;
          }
          const aIdx = CHAIN_PRIORITY.indexOf(a.chain);
          const bIdx = CHAIN_PRIORITY.indexOf(b.chain);
          return (aIdx === -1 ? 999 : aIdx) - (bIdx === -1 ? 999 : bIdx);
        });
        const best = exact[0];
        matchedChain = best.chain;
        matchedChainName = best.chainName;
        matchedTokenId = best.id;
        matchedLogoUrl = best.logoUrl;
      }
    }
  }

  // 2a. Fast Chaintable aggregated spot + 24h historical + cached token metadata logo lookup in parallel
  if (matchedChain && matchedTokenId) {
    const [prices, hist, detail, history7d, walletInfo] = await Promise.all([
      getOnchainTokenPrices(matchedChain, [matchedTokenId]).catch(() => new Map()),
      getOnchainTokenHistoryPrice(matchedChain, matchedTokenId, ts24h).catch(() => ({
        priceUsd: null,
      })),
      matchedLogoUrl
        ? Promise.resolve(null)
        : getCachedTokenDetail(matchedChain, matchedTokenId),
      includeHistory
        ? getCexDailyKlines(symbol, 7).then(summarizeKlines).catch(() => undefined)
        : Promise.resolve(undefined),
      resolveWalletHolding(params.pageContext, symbol, matchedTokenId),
    ]);

    const spot = prices.get(matchedTokenId);
    if (spot) {
      const { change24hUsd, change24hPct } = computeDelta(spot.priceUsd, hist.priceUsd);
      const resolvedLogo = matchedLogoUrl ?? detail?.logoUrl ?? walletInfo.logoUrl ?? null;
      const safeSymbol = sanitizeSymbol(symbol);
      const safeName = sanitizeUntrustedLabel(detail?.name || matchedName, 48) || safeSymbol;
      return {
        ok: true,
        payload: {
          symbol: safeSymbol,
          name: safeName,
          chain: matchedChain,
          chainName: matchedChainName ?? matchedChain,
          tokenId: matchedTokenId,
          logoUrl: resolvedLogo,
          source: 'market',
          priceUsd: spot.priceUsd,
          price24hAgoUsd: hist.priceUsd,
          change24hUsd,
          change24hPct,
          updatedAt: spot.timeAt || null,
          ...(history7d ? { history7d } : {}),
          ...(walletInfo.holding ? { walletHolding: walletInfo.holding } : {}),
        },
      };
    }
  }

  // 3. CEX multi-exchange fallback (BTC, SOL, DOGE, XRP, SUI, TON, or unlisted EVM symbols)
  const nowMs = nowSec * 1000;
  const [cexRates, hourlyKlines, dailyKlines, walletInfo, cexLogoUrl] = await Promise.all([
    getCexPairRates(symbol).catch(() => null),
    getCexHourlyKlines(symbol, 28).catch(() => [] as CexDailyKline[]),
    getCexDailyKlines(symbol, includeHistory ? 7 : 2).catch(() => [] as CexDailyKline[]),
    resolveWalletHolding(params.pageContext, symbol, null),
    resolveCexLogoUrl(symbol).catch(() => null),
  ]);

  const spotUsd = cexRates?.medianRate ?? hourlyKlines[0]?.close ?? dailyKlines[0]?.close ?? null;
  if (spotUsd === null) {
    return {
      ok: false,
      error: `No live USD price found for "${rawQuery}" on Chaintable spot or CEX feeds.`,
    };
  }

  const prevClose = findRolling24hReferencePrice(hourlyKlines, dailyKlines, nowMs);
  const { change24hUsd, change24hPct } = computeDelta(spotUsd, prevClose);
  const history7d = includeHistory ? summarizeKlines(dailyKlines) : undefined;
  const exchanges = cexRates?.rates.map((r) => r.cexId) ?? [];

  const safeSymbol = sanitizeSymbol(symbol);
  return {
    ok: true,
    payload: {
      symbol: safeSymbol,
      name: safeSymbol,
      chain: null,
      chainName: null,
      tokenId: null,
      logoUrl: walletInfo.logoUrl ?? matchedLogoUrl ?? cexLogoUrl ?? null,
      source: 'cex',
      priceUsd: Number(spotUsd.toPrecision(7)),
      price24hAgoUsd: prevClose !== null ? Number(prevClose.toPrecision(7)) : null,
      change24hUsd,
      change24hPct,
      updatedAt:
        cexRates?.updatedAt ??
        hourlyKlines[0]?.openTimeAt ??
        dailyKlines[0]?.openTimeAt ??
        null,
      exchanges,
      ...(history7d ? { history7d } : {}),
      ...(walletInfo.holding ? { walletHolding: walletInfo.holding } : {}),
    },
  };
}

export const tokenPriceTool = defineServerTool<
  z.infer<typeof inputSchema>,
  TokenPricePayload,
  PortfolioPageContext
>({
  name: 'get_token_price',
  description:
    'Fetches live Chaintable aggregated spot USD price, 24h price change, and optional 7-day OHLCV range/volume for ANY crypto token (ETH, BTC, SOL, USDC, ERC-20 symbols or 0x contract addresses) regardless of whether the current wallet holds it.',
  inputSchema,
  execute: async (input, ctx) => {
    const rawQuery = input.query.trim();
    const res = await fetchLiveTokenPrice({
      query: rawQuery,
      chain: input.chain,
      includeHistory: input.includeHistory,
      pageContext: ctx.pageContext,
    });
    if (!res.ok) {
      return {
        llmView: {
          query: rawQuery,
          ...(res.chain ? { chain: res.chain } : {}),
          error: res.error,
        },
      };
    }
    return {
      llmView: toTokenPriceLlmView(res.payload),
      uiCard: {
        type: 'token-price',
        title: `${res.payload.symbol} Price`,
        payload: res.payload,
      },
    };
  },
});
