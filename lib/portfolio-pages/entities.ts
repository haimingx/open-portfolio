import { BLOCK_META } from './block-meta';
import { MAX_LENS_TOKENS, MAX_PAGE_WALLETS, type PageBlockType } from './constants';
import { normalizeLensToken } from './lens-url';
import type { PageBlock, PageSpecV1, PageWallet } from './spec';

export function isWalletBlockType(type: PageBlockType): boolean {
  return BLOCK_META[type].requiresWallet;
}

export function hasWalletBlocks(spec: Pick<PageSpecV1, 'blocks'>): boolean {
  return spec.blocks.some((b) => BLOCK_META[b.type].requiresWallet);
}

export function requiresComparePair(spec: Pick<PageSpecV1, 'blocks' | 'hero'>): boolean {
  return spec.hero.mode === 'compare' || spec.blocks.some((b) => b.type === 'wallet-compare');
}

export function hasTokenBlocks(spec: Pick<PageSpecV1, 'blocks'>): boolean {
  return spec.blocks.some((b) => BLOCK_META[b.type].usesTokenPrice);
}

export function extractSpecSymbols(spec: Pick<PageSpecV1, 'blocks'>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (sym: string) => {
    const clean = sym.trim().replace(/^\$/, '').toUpperCase();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };
  for (const b of spec.blocks) {
    if (b.type === 'token-chart') {
      push(b.symbol);
    } else if (b.type === 'market-benchmark') {
      for (const s of b.symbols) push(s);
    }
  }
  return out;
}

export function extractSpecProtocols(spec: Pick<PageSpecV1, 'blocks'>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const addList = (list?: readonly string[]) => {
    if (!list) return;
    for (const item of list) {
      const key = item.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
  };
  for (const b of spec.blocks) {
    if (b.type === 'holdings-table' || b.type === 'allocation-breakdown') {
      addList(b.protocols);
    } else if (b.type === 'kpi-strip') {
      for (const item of b.metrics) {
        if (typeof item !== 'string') addList(item.protocols);
      }
    } else if (b.type === 'watchlist-rules') {
      for (const rule of b.rules) {
        addList(rule.protocols);
      }
    }
  }
  return out;
}

export interface LensOverrideResult {
  spec: PageSpecV1;
  isOverridden: boolean;
  isAddressOverridden: boolean;
  isTokenOverridden: boolean;
}

/**
 * Pure read-time override applicator: rebinds wallets and/or token symbols while
 * remapping stale multi-wallet block/metric/rule walletId filters so single-address
 * overrides never silently produce $0 slices.
 */
export function applyLensOverrides(
  spec: PageSpecV1,
  overrides: {
    wallets?: readonly PageWallet[];
    tokens?: readonly string[];
  },
): LensOverrideResult {
  const hasWalletOverride = Boolean(overrides.wallets && overrides.wallets.length > 0);
  const cleanTokens = (overrides.tokens ?? [])
    .map((t) => normalizeLensToken(t))
    .filter((t): t is string => Boolean(t));
  const hasTokenOverride = cleanTokens.length > 0;

  if (!hasWalletOverride && !hasTokenOverride) {
    return {
      spec,
      isOverridden: false,
      isAddressOverridden: false,
      isTokenOverridden: false,
    };
  }

  const nextWallets: PageWallet[] = hasWalletOverride
    ? overrides.wallets!.slice(0, MAX_PAGE_WALLETS).map((w, idx) => ({
        ...w,
        id: w.id || `w${idx + 1}`,
      }))
    : spec.wallets;

  const validWalletIds = new Set(nextWallets.map((w) => w.id));
  const remapRequiredWalletScope = (walletId: string): string =>
    walletId === 'all' || validWalletIds.has(walletId) ? walletId : 'all';
  const remapOptionalWalletScope = (walletId?: string): string | undefined => {
    if (!walletId || walletId === 'all' || validWalletIds.has(walletId)) return walletId;
    return undefined;
  };

  const specHasTokenChart = spec.blocks.some((b) => b.type === 'token-chart');
  let tokenChartCursor = 0;
  const nextBlocks: PageBlock[] = spec.blocks.map((block): PageBlock => {
    let next: PageBlock = block;

    if (hasWalletOverride) {
      if (next.type === 'kpi-strip') {
        next = {
          ...next,
          walletId: remapRequiredWalletScope(next.walletId),
          metrics: next.metrics.map((m) =>
            typeof m === 'string'
              ? m
              : {
                  ...m,
                  walletId: remapOptionalWalletScope(m.walletId),
                },
          ),
        };
      } else if (next.type === 'watchlist-rules') {
        next = {
          ...next,
          rules: next.rules.map((r) => ({
            ...r,
            walletId: remapOptionalWalletScope(r.walletId),
          })),
        };
      } else if (next.type === 'wallet-compare') {
        if (nextWallets.length >= 2) {
          next = {
            ...next,
            firstWalletId: nextWallets[0].id,
            secondWalletId: nextWallets[1].id,
          };
        }
      } else if ('walletId' in next) {
        next = {
          ...next,
          walletId: remapRequiredWalletScope(next.walletId),
        };
      }
    }

    if (hasTokenOverride) {
      if (next.type === 'token-chart') {
        const sym = cleanTokens[tokenChartCursor] ?? cleanTokens[0];
        tokenChartCursor += 1;
        next = {
          ...next,
          symbol: sym,
        };
      } else if (next.type === 'market-benchmark') {
        // When pivoting a single ticker on a Folio that pairs a token-chart with a benchmark deck,
        // preserve the benchmark strip so visitors can click between tickers freely.
        if (specHasTokenChart && cleanTokens.length === 1) {
          const focusSym = cleanTokens[0];
          const existing = next.symbols.map((s) => s.toUpperCase());
          const preserved = existing.includes(focusSym)
            ? next.symbols
            : [focusSym, ...next.symbols].slice(0, MAX_LENS_TOKENS);
          next = {
            ...next,
            symbols: preserved,
          };
        } else {
          next = {
            ...next,
            symbols: [...new Set(cleanTokens)].slice(0, MAX_LENS_TOKENS),
          };
        }
      }
    }

    return next;
  });

  const nextHero =
    hasWalletOverride && spec.hero.mode === 'compare' && nextWallets.length < 2
      ? { ...spec.hero, mode: 'value' as const, scope: 'primary' as const }
      : hasWalletOverride
        ? {
            ...spec.hero,
            scope: (nextWallets.length > 1 ? 'combined' : 'primary') as 'combined' | 'primary',
          }
        : spec.hero;

  return {
    spec: {
      ...spec,
      wallets: nextWallets,
      hero: nextHero,
      blocks: nextBlocks,
    },
    isOverridden: hasWalletOverride || hasTokenOverride,
    isAddressOverridden: hasWalletOverride,
    isTokenOverridden: hasTokenOverride,
  };
}
