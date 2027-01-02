import 'server-only';

import { getPortfolio as defaultGetPortfolio } from '@/lib/fetch-portfolio';
import { shortAddress } from '@/lib/format';
import { getHistory as defaultGetHistory } from '@/lib/history';
import { sanitizeSymbol, sanitizeUntrustedLabel } from '@/lib/sanitize';
import { storyData } from '@/lib/story';
import type { ChainMeta, HistoryPoint, Portfolio } from '@/lib/types';
import type { ResolvedWalletSummary } from './resolved-types';
import type { PageSpecV1, PageWallet } from './spec';
import { distinctWalletBadgeName } from './wallet-identity';

export function sanitizeFolioPortfolio(
  portfolio: Portfolio,
  specWallet?: PageWallet,
  options?: { preferDistinctLabel?: boolean },
): Portfolio {
  const safeName = options?.preferDistinctLabel && specWallet
    ? distinctWalletBadgeName(
        portfolio.address,
        sanitizeUntrustedLabel(specWallet.label, 80),
        sanitizeUntrustedLabel(specWallet.ensName ?? portfolio.name, 80),
      )
    : sanitizeUntrustedLabel(specWallet?.ensName ?? portfolio.name, 80) || null;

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

export function buildWalletSummary(
  wallet: PageWallet,
  portfolio: Portfolio,
): ResolvedWalletSummary {
  const ensName = portfolio.name;
  const rawLabel = wallet.label ? sanitizeUntrustedLabel(wallet.label, 40) || null : null;
  const label = distinctWalletBadgeName(wallet.address, rawLabel);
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

export function collectHistoryWalletIds(spec: PageSpecV1): Set<string> {
  const needed = new Set<string>();
  if (spec.wallets.length === 0) return needed;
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
    } else if (block.type === 'kpi-strip') {
      for (const item of block.metrics) {
        const metricName = typeof item === 'string' ? item : item.metric;
        if (metricName === 'seven_day_change_pct') {
          addScope(typeof item === 'string' ? block.walletId : (item.walletId ?? block.walletId));
        }
      }
    } else if (block.type === 'watchlist-rules') {
      for (const rule of block.rules) {
        if (rule.metric === 'seven_day_change_pct') {
          addScope(rule.walletId ?? 'all');
        }
      }
    }
  }

  return needed;
}

export async function fetchHistoryWithBudget(
  address: string,
  portfolio: Portfolio,
  getHistoryFn: (address: string, chains: ChainMeta[], now?: number) => Promise<HistoryPoint[]> = defaultGetHistory,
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

export interface FetchedFolioWallets {
  walletsById: Map<string, PageWallet>;
  portfoliosById: Map<string, Portfolio>;
  summariesById: Map<string, ResolvedWalletSummary>;
  portfolios: Portfolio[];
}

export async function fetchSanitizedPortfolios(
  wallets: readonly PageWallet[],
  getPortfolioFn: (address: string) => Promise<Portfolio> = defaultGetPortfolio,
  options?: { preferDistinctLabel?: boolean },
): Promise<FetchedFolioWallets> {
  const walletsById = new Map<string, PageWallet>();
  const portfoliosById = new Map<string, Portfolio>();
  const summariesById = new Map<string, ResolvedWalletSummary>();
  const portfolios: Portfolio[] = [];

  if (wallets.length === 0) {
    return { walletsById, portfoliosById, summariesById, portfolios };
  }

  const uniqueAddresses = [...new Set(wallets.map((w) => w.address.toLowerCase()))];
  const rawEntries = await Promise.all(
    uniqueAddresses.map(async (address) => [address, await getPortfolioFn(address)] as const),
  );
  const rawByAddress = new Map<string, Portfolio>(rawEntries);

  for (const w of wallets) {
    const raw = rawByAddress.get(w.address.toLowerCase())!;
    const clean = sanitizeFolioPortfolio(raw, w, options);
    walletsById.set(w.id, w);
    portfoliosById.set(w.id, clean);
    summariesById.set(w.id, buildWalletSummary(w, clean));
    portfolios.push(clean);
  }

  return { walletsById, portfoliosById, summariesById, portfolios };
}
