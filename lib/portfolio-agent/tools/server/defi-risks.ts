import 'server-only';

import { z } from 'zod';
import { defineServerTool } from '@/lib/agent-core';
import { getPortfolio } from '@/lib/fetch-portfolio';
import { analyzePortfolioRisks, groupTokens, healthLevel } from '@/lib/portfolio';
import { resolveWalletRoute, withRouteName } from '@/lib/wallet-route';
import type { PortfolioPageContext } from '../../context';
import { ChainParamSchema, WalletParamSchema, sanitizeSymbol, sanitizeUntrustedLabel } from './shared';

const inputSchema = z.object({
  wallet: WalletParamSchema,
  chain: ChainParamSchema.describe('Optional chain id filter (e.g. eth, base, arb).'),
});

export const defiRisksTool = defineServerTool<
  z.infer<typeof inputSchema>,
  unknown,
  PortfolioPageContext
>({
  name: 'analyze_defi_risks',
  description:
    'Evaluates asset/chain concentration, DeFi debt positions, health factor bands (<1.1 critical, <1.5 low), and collateral vs borrowed breakdown.',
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
    const scopedPositions = chainFilter
      ? portfolio.positions.filter((p) => p.chain === chainFilter)
      : portfolio.positions;
    const scopedPortfolio = chainFilter
      ? {
          ...portfolio,
          chains: portfolio.chains.filter((c) => c.id === chainFilter),
          tokens: portfolio.tokens.filter((t) => t.chain === chainFilter),
          positions: scopedPositions,
          total: portfolio.chains.find((c) => c.id === chainFilter)?.value ?? 0,
          debt: scopedPositions.reduce((sum, p) => sum + p.debt, 0),
        }
      : portfolio;

    const grouped = groupTokens(scopedPortfolio.tokens, true);
    const risks = analyzePortfolioRisks(scopedPortfolio, grouped);
    const unpricedCount = scopedPortfolio.tokens.filter((t) => t.price === null).length;
    const zeroPriceCount = scopedPortfolio.tokens.filter((t) => t.price === 0).length;
    const failedChains = portfolio.failedChains.map(
      (c) => sanitizeUntrustedLabel(c.name, 40) || c.id,
    );

    const debtDetails = risks.borrowedPositions.map((p) => ({
      key: `${p.chain}:${p.poolId}`,
      protocol: sanitizeUntrustedLabel(p.protocol, 48) || 'Protocol',
      chain: p.chain,
      kind: sanitizeUntrustedLabel(p.kind, 48) || 'Position',
      netUsd: Number(p.net.toFixed(2)),
      debtUsd: Number(p.debt.toFixed(2)),
      health: p.health !== null ? Number(p.health.toFixed(2)) : null,
      liquidationBufferPct:
        p.health !== null
          ? p.health > 1
            ? Number((((p.health - 1) / p.health) * 100).toFixed(1))
            : 0
          : null,
      severity: p.health !== null ? healthLevel(p.health) : null,
      supplied: p.supplied
        .slice(0, 4)
        .map((a) => ({ symbol: sanitizeSymbol(a.symbol), valueUsd: Number(a.value.toFixed(2)) })),
      borrowed: p.borrowed
        .slice(0, 4)
        .map((a) => ({ symbol: sanitizeSymbol(a.symbol), valueUsd: Number(a.value.toFixed(2)) })),
    }));

    const payload = {
      address: portfolio.address,
      asOf: new Date(portfolio.generatedAt).toISOString(),
      ...(chainFilter ? { chainFilter } : {}),
      totalUsd: Number(scopedPortfolio.total.toFixed(2)),
      totalDebtUsd: Number(risks.totalDebt.toFixed(2)),
      largestHolding: risks.largestHolding
        ? {
            name: sanitizeUntrustedLabel(risks.largestHolding.name, 48) || 'Asset',
            valueUsd: Number(risks.largestHolding.value.toFixed(2)),
            sharePct: Number(risks.largestHolding.share.toFixed(1)),
          }
        : null,
      largestChain: risks.largestChain
        ? {
            id: risks.largestChain.id,
            name: sanitizeUntrustedLabel(risks.largestChain.name, 40) || risks.largestChain.id,
            sharePct: Number(risks.largestChain.share.toFixed(1)),
          }
        : null,
      criticalCount: risks.criticalPositions.length,
      lowHealthCount: risks.lowHealthPositions.length,
      unpricedCount,
      zeroPriceCount,
      failedChains,
      debtPositions: debtDetails,
    };

    return {
      llmView: payload,
      uiCard: {
        type: 'risk-alert',
        title: chainFilter ? `DeFi & Concentration Risk (${chainFilter})` : 'DeFi & Concentration Risk',
        payload,
      },
    };
  },
});
