import 'server-only';

import { z } from 'zod';
import { defineServerTool } from '@/lib/agent-core';
import { getPortfolio } from '@/lib/fetch-portfolio';
import { groupTokens } from '@/lib/portfolio';
import { resolveWalletRoute, withRouteName } from '@/lib/wallet-route';
import type { PortfolioPageContext } from '../../context';
import { ChainParamSchema, WalletParamSchema, sanitizeSymbol, sanitizeUntrustedLabel } from './shared';

const inputSchema = z.object({
  wallet: WalletParamSchema,
  chain: ChainParamSchema.describe('Filter to a single chain id such as eth, base, arb.'),
  symbol: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .optional()
    .describe('Optional token symbol or protocol name filter (e.g. ETH, USDC, Aave) to avoid top-N truncation.'),
  filter: z
    .enum(['all', 'unpriced', 'dust'])
    .optional()
    .default('all')
    .describe('Token subset filter: "all" (default), "unpriced" (price is null or 0), or "dust" (positive value below maxUsd, default $10).'),
  minUsd: z.number().min(0).optional().describe('Minimum USD value filter.'),
  maxUsd: z.number().min(0).optional().describe('Maximum USD value filter (also sets the dust threshold, default 10).'),
  kind: z
    .enum(['tokens', 'positions', 'all'])
    .default('all')
    .describe(
      'Subset to return: "all" (default) returns BOTH held tokens AND DeFi positions in one call. Pass "tokens" or "positions" only when exclusively requesting one subset; never make two overlapping inspect_holdings calls in one turn for tokens and positions.',
    ),
  merge: z.boolean().default(true).describe('Merge same-symbol tokens across chains when unfiltered.'),
  limit: z.number().int().min(1).max(30).default(12),
});

function buildHoldingsCardTitle(options: {
  subsetFilter: 'all' | 'unpriced' | 'dust';
  kind: 'tokens' | 'positions' | 'all';
  dustCeiling: number;
  symbol?: string;
  chainDisplayName: string | null;
}): string {
  const { subsetFilter, kind, dustCeiling, symbol, chainDisplayName } = options;
  if (subsetFilter === 'unpriced') {
    return chainDisplayName ? `Unpriced Tokens on ${chainDisplayName}` : 'Unpriced Tokens';
  }
  if (subsetFilter === 'dust') {
    return chainDisplayName
      ? `Dust Tokens on ${chainDisplayName} (< $${dustCeiling})`
      : `Dust Tokens (< $${dustCeiling})`;
  }
  if (kind === 'positions') {
    if (symbol) return `DeFi Positions matching ${symbol}`;
    return chainDisplayName ? `DeFi Positions on ${chainDisplayName}` : 'DeFi Positions';
  }
  if (kind === 'tokens') {
    if (symbol) return `Tokens matching ${symbol}`;
    return chainDisplayName ? `Tokens on ${chainDisplayName}` : 'Token Holdings';
  }
  if (symbol) return `Holdings matching ${symbol}`;
  return chainDisplayName ? `Holdings on ${chainDisplayName}` : 'Holdings Breakdown';
}

export const inspectHoldingsTool = defineServerTool<
  z.infer<typeof inputSchema>,
  unknown,
  PortfolioPageContext
>({
  name: 'inspect_holdings',
  description:
    'Inspects a wallet’s held token balances, unit prices, AND DeFi positions in a single call (kind defaults to "all"), with optional chain, symbol/protocol, unpriced/dust, USD value, kind, and cross-chain merge filters. For general spot/market token prices (including tokens the wallet may not hold), use get_token_price.',
  inputSchema,
  execute: async (input, ctx) => {
    const target = input.wallet ?? ctx.pageContext?.wallet?.address;
    if (!target) {
      return {
        llmView: {
          error:
            'No wallet specified and no wallet page is open. Ask the user for an EVM address or ENS name.',
        },
      };
    }
    const route = await resolveWalletRoute(target);
    if (!route) {
      return { llmView: { error: `Could not resolve wallet "${target}".` } };
    }

    const portfolio = withRouteName(await getPortfolio(route.address), route.name);
    const chainFilter = input.chain?.toLowerCase();
    const symbolFilter = input.symbol?.trim().toLowerCase();
    const subsetFilter = input.filter ?? 'all';
    const minUsd = input.minUsd ?? 0;
    const dustCeiling = input.maxUsd ?? 10;
    const total = portfolio.total;
    const failedChains = portfolio.failedChains.map(
      (c) => sanitizeUntrustedLabel(c.name, 40) || c.id,
    );

    const chainScopedTokens = chainFilter
      ? portfolio.tokens.filter((t) => t.chain === chainFilter)
      : portfolio.tokens;
    const shouldMerge = input.merge && !chainFilter;

    // Group across chains BEFORE applying USD/dust thresholds so multi-chain tokens (e.g. $8 + $6 + $4) are judged by their merged total.
    let grouped = groupTokens(chainScopedTokens, shouldMerge).filter((g) => {
      const isUnpriced = g.price === null || g.price === 0;
      if (subsetFilter === 'unpriced') {
        return isUnpriced;
      }
      if (subsetFilter === 'dust') {
        return !isUnpriced && g.value > 0 && g.value < dustCeiling && g.value >= minUsd;
      }
      if (g.value < minUsd) return false;
      if (input.maxUsd !== undefined && g.value > input.maxUsd) return false;
      return true;
    });
    if (symbolFilter) {
      grouped = grouped
        .filter((g) => g.symbol.toLowerCase().includes(symbolFilter))
        .sort(
          (a, b) =>
            Number(b.symbol.toLowerCase() === symbolFilter) -
              Number(a.symbol.toLowerCase() === symbolFilter) || b.value - a.value,
        );
    }
    const totalMatchedTokens = input.kind === 'positions' ? 0 : grouped.length;
    const slicedTokens = input.kind === 'positions' ? [] : grouped.slice(0, input.limit);
    const tokenRows = slicedTokens.map((g) => {
      const isUnpriced = g.price === null || g.price === 0;
      // Compute top-4 per-chain breakdown on merged multi-chain tokens so one call answers "where is my USDC?".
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
      input.kind === 'positions' || (input.kind === 'all' && subsetFilter === 'all');

    const positionMatches = includePositions
      ? portfolio.positions.filter((p) => {
          if (chainFilter && p.chain !== chainFilter) return false;
          if (Math.abs(p.net) < minUsd) return false;
          if (input.maxUsd !== undefined && Math.abs(p.net) > input.maxUsd) return false;
          if (!symbolFilter) return true;
          const inProtocol = p.protocol.toLowerCase().includes(symbolFilter);
          const inAssets = [...p.supplied, ...p.borrowed, ...p.rewards].some((a) =>
            a.symbol.toLowerCase().includes(symbolFilter),
          );
          return inProtocol || inAssets;
        })
      : [];

    const summarizeAssets = (assets: typeof portfolio.positions[number]['supplied']) =>
      assets.slice(0, 5).map((a) => ({
        symbol: sanitizeSymbol(a.symbol),
        amount: Number(a.amount.toPrecision(6)),
        priceUsd: a.price,
        valueUsd: Number(a.value.toFixed(2)),
      }));

    const positionRows =
      input.kind === 'tokens'
        ? []
        : positionMatches.slice(0, input.limit).map((p) => {
            const supplied = p.supplied.length > 0 ? summarizeAssets(p.supplied) : undefined;
            const borrowed = p.borrowed.length > 0 ? summarizeAssets(p.borrowed) : undefined;
            const rewards = p.rewards.length > 0 ? summarizeAssets(p.rewards) : undefined;
            return {
              key: `${p.chain}:${p.poolId}`,
              protocol: sanitizeUntrustedLabel(p.protocol, 48) || 'Protocol',
              kind: sanitizeUntrustedLabel(p.kind, 48) || 'Position',
              chain: p.chain,
              assets: p.assets.map((a) => sanitizeSymbol(a)),
              netUsd: Number(p.net.toFixed(2)),
              debtUsd: Number(p.debt.toFixed(2)),
              health: p.health !== null ? Number(p.health.toFixed(2)) : null,
              sharePct: total > 0 ? Number(((p.net / total) * 100).toFixed(1)) : 0,
              protocolLogoUrl: p.protocolLogoUrl,
              ...(supplied ? { supplied } : {}),
              ...(borrowed ? { borrowed } : {}),
              ...(rewards ? { rewards } : {}),
            };
          });

    const totalMatchedPositions = input.kind === 'tokens' ? 0 : positionMatches.length;
    const totalMatchedCount = totalMatchedTokens + totalMatchedPositions;
    const shownTotalUsd = Number(
      (
        tokenRows.slice(0, 6).reduce((sum, t) => sum + t.valueUsd, 0) +
        positionRows.slice(0, 5).reduce((sum, p) => sum + p.netUsd, 0)
      ).toFixed(2),
    );
    const chainDisplayName = chainFilter
      ? portfolio.chains.find((c) => c.id === chainFilter)?.name ?? chainFilter
      : null;

    return {
      llmView: {
        address: portfolio.address,
        asOf: new Date(portfolio.generatedAt).toISOString(),
        chainFilter: chainFilter ?? 'all',
        ...(subsetFilter !== 'all' ? { filter: subsetFilter } : {}),
        ...(symbolFilter ? { symbolFilter } : {}),
        minUsd,
        ...(input.maxUsd !== undefined ? { maxUsd: input.maxUsd } : {}),
        failedChains,
        tokens: tokenRows.map(({ key, symbol, chains, amount, priceUsd, valueUsd, sharePct, unpriced, perChain }) => ({
          key,
          symbol,
          chains,
          amount,
          priceUsd,
          valueUsd,
          sharePct,
          ...(unpriced ? { unpriced: true } : {}),
          ...(perChain ? { perChain } : {}),
        })),
        positions: positionRows.map(
          ({ key, protocol, kind, chain, netUsd, debtUsd, health, sharePct, supplied, borrowed, rewards }) => ({
            key,
            protocol,
            kind,
            chain,
            netUsd,
            debtUsd,
            health,
            sharePct,
            ...(supplied ? { supplied } : {}),
            ...(borrowed ? { borrowed } : {}),
            ...(rewards ? { rewards } : {}),
          }),
        ),
      },
      uiCard: {
        type: 'holdings-list',
        title: buildHoldingsCardTitle({
          subsetFilter,
          kind: input.kind,
          dustCeiling,
          symbol: input.symbol?.trim(),
          chainDisplayName,
        }),
        payload: {
          address: portfolio.address,
          filter: subsetFilter,
          chainFilter: chainFilter ?? null,
          totalMatchedCount,
          shownTotalUsd,
          tokens: tokenRows,
          positions: positionRows,
        },
      },
    };
  },
});
