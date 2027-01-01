import 'server-only';

import { z } from 'zod';
import { defineServerTool } from '@/lib/agent-core';
import { compareWallets } from '@/lib/compare';
import { getPortfolio } from '@/lib/fetch-portfolio';
import { walletLabel } from '@/lib/format';
import { analyzePortfolioRisks, groupTokens } from '@/lib/portfolio';
import { storyData } from '@/lib/story';
import { resolveWalletRoute, withRouteName } from '@/lib/wallet-route';
import type { PortfolioPageContext } from '../../context';
import { sanitizeSymbol, sanitizeUntrustedLabel } from './shared';

const inputSchema = z.object({
  first: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe('First public wallet address or ENS; defaults to the currently inspected page wallet.'),
  second: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe('Second public wallet address or ENS; defaults to the compared page wallet.'),
});

export const compareWalletsTool = defineServerTool<
  z.infer<typeof inputSchema>,
  unknown,
  PortfolioPageContext
>({
  name: 'compare_wallets',
  description:
    'Compares two wallets side-by-side on total net worth, DeFi debt and health risk, on-chain age, shared vs unique chains, and shared vs unique token holdings.',
  inputSchema,
  execute: async (input, ctx) => {
    const firstInput = input.first ?? ctx.pageContext?.wallet?.address;
    const secondInput = input.second ?? ctx.pageContext?.compareWallet?.address;
    if (!firstInput || !secondInput) {
      return { llmView: { error: 'Two wallets are required for comparison.' } };
    }

    const [routeA, routeB] = await Promise.all([
      resolveWalletRoute(firstInput),
      resolveWalletRoute(secondInput),
    ]);
    if (!routeA || !routeB) {
      return { llmView: { error: 'Could not resolve one or both wallet identifiers.' } };
    }

    const [rawA, rawB] = await Promise.all([
      getPortfolio(routeA.address),
      getPortfolio(routeB.address),
    ]);
    const a = withRouteName(rawA, routeA.name);
    const b = withRouteName(rawB, routeB.name);
    const verdict = compareWallets(a, b);
    const storyA = storyData(a);
    const storyB = storyData(b);

    const chainsA = new Set(a.chains.map((c) => c.id));
    const chainsB = new Set(b.chains.map((c) => c.id));
    const sharedChains = [...chainsA].filter((id) => chainsB.has(id));
    const onlyA = [...chainsA].filter((id) => !chainsB.has(id));
    const onlyB = [...chainsB].filter((id) => !chainsA.has(id));

    const groupedA = groupTokens(a.tokens, true);
    const groupedB = groupTokens(b.tokens, true);
    const risksA = analyzePortfolioRisks(a, groupedA);
    const risksB = analyzePortfolioRisks(b, groupedB);

    const mapA = new Map<string, { symbol: string; valueUsd: number }>();
    for (const g of groupedA) {
      const cleanSym = sanitizeSymbol(g.symbol);
      const sym = cleanSym.toUpperCase();
      const prev = mapA.get(sym);
      mapA.set(sym, { symbol: cleanSym, valueUsd: (prev?.valueUsd ?? 0) + g.value });
    }
    const mapB = new Map<string, { symbol: string; valueUsd: number }>();
    for (const g of groupedB) {
      const cleanSym = sanitizeSymbol(g.symbol);
      const sym = cleanSym.toUpperCase();
      const prev = mapB.get(sym);
      mapB.set(sym, { symbol: cleanSym, valueUsd: (prev?.valueUsd ?? 0) + g.value });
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

    const topSymbols = (grouped: typeof groupedA) =>
      grouped
        .slice(0, 5)
        .map((g) => ({ symbol: sanitizeSymbol(g.symbol), valueUsd: Number(g.value.toFixed(2)) }));

    const result = {
      first: {
        address: a.address,
        path: routeA.path,
        label: sanitizeUntrustedLabel(walletLabel(a), 48) || a.address,
        asOf: new Date(a.generatedAt).toISOString(),
        totalUsd: Number(a.total.toFixed(2)),
        debtUsd: Number(a.debt.toFixed(2)),
        debtRatioPct: a.total > 0 ? Number(((a.debt / a.total) * 100).toFixed(1)) : 0,
        chainCount: a.chains.length,
        positionCount: a.positions.length,
        criticalCount: risksA.criticalPositions.length,
        lowHealthCount: risksA.lowHealthPositions.length,
        failedChains: a.failedChains.map((c) => sanitizeUntrustedLabel(c.name, 40) || c.id),
        age: storyA?.age ?? null,
        topTokens: topSymbols(groupedA),
      },
      second: {
        address: b.address,
        path: routeB.path,
        label: sanitizeUntrustedLabel(walletLabel(b), 48) || b.address,
        asOf: new Date(b.generatedAt).toISOString(),
        totalUsd: Number(b.total.toFixed(2)),
        debtUsd: Number(b.debt.toFixed(2)),
        debtRatioPct: b.total > 0 ? Number(((b.debt / b.total) * 100).toFixed(1)) : 0,
        chainCount: b.chains.length,
        positionCount: b.positions.length,
        criticalCount: risksB.criticalPositions.length,
        lowHealthCount: risksB.lowHealthPositions.length,
        failedChains: b.failedChains.map((c) => sanitizeUntrustedLabel(c.name, 40) || c.id),
        age: storyB?.age ?? null,
        topTokens: topSymbols(groupedB),
      },
      verdict,
      sharedChains,
      onlyFirstChains: onlyA,
      onlySecondChains: onlyB,
      sharedTokens,
      onlyFirstTopTokens,
      onlySecondTopTokens,
    };

    const { path: _firstPath, ...firstLlm } = result.first;
    const { path: _secondPath, ...secondLlm } = result.second;
    void _firstPath;
    void _secondPath;

    return {
      llmView: {
        ...result,
        first: firstLlm,
        second: secondLlm,
      },
      uiCard: {
        type: 'wallet-compare',
        title: `${result.first.label} vs ${result.second.label}`,
        payload: result,
      },
    };
  },
});
