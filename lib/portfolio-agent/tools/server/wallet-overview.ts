import 'server-only';

import { z } from 'zod';
import { defineServerTool } from '@/lib/agent-core';
import { getPortfolio } from '@/lib/fetch-portfolio';
import { walletLabel } from '@/lib/format';
import { storyData } from '@/lib/story';
import { resolveWalletRoute, withRouteName } from '@/lib/wallet-route';
import type { PortfolioPageContext } from '../../context';
import { WalletParamSchema, sanitizeUntrustedLabel } from './shared';

const inputSchema = z.object({
  wallet: WalletParamSchema,
});

export const walletOverviewTool = defineServerTool<
  z.infer<typeof inputSchema>,
  unknown,
  PortfolioPageContext
>({
  name: 'get_wallet_overview',
  description:
    'Reads total net worth, debt, chain breakdown, failed chains, and on-chain age/story for a wallet address or ENS name.',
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

    const raw = await getPortfolio(route.address);
    const portfolio = withRouteName(raw, route.name);
    const story = storyData(portfolio);
    const topChains = portfolio.chains.slice(0, 6).map((c) => ({
      id: c.id,
      name: sanitizeUntrustedLabel(c.name, 40) || c.id,
      valueUsd: Number(c.value.toFixed(2)),
      sharePct: Number(c.share.toFixed(1)),
      logoUrl: c.logoUrl,
    }));
    const otherChains = portfolio.chains.slice(6);
    const otherChainsUsd =
      otherChains.length > 0
        ? Number(otherChains.reduce((sum, c) => sum + c.value, 0).toFixed(2))
        : 0;
    const asOf = new Date(portfolio.generatedAt).toISOString();
    const safeName = portfolio.name ? sanitizeUntrustedLabel(portfolio.name, 48) || null : null;
    const safeLabel = sanitizeUntrustedLabel(walletLabel(portfolio), 48) || portfolio.address;

    const summary = {
      address: portfolio.address,
      name: safeName,
      label: safeLabel,
      path: route.path,
      asOf,
      totalUsd: Number(portfolio.total.toFixed(2)),
      debtUsd: Number(portfolio.debt.toFixed(2)),
      chainCount: portfolio.chains.length,
      tokenCount: portfolio.tokens.length,
      positionCount: portfolio.positions.length,
      topChains,
      ...(otherChains.length > 0 ? { otherChainsUsd } : {}),
      failedChains: portfolio.failedChains.map((c) => sanitizeUntrustedLabel(c.name, 40) || c.id),
      story: story
        ? {
            age: story.age,
            firstActiveYear: new Date(story.since).getUTCFullYear(),
            chainsReached: story.chains,
          }
        : null,
    };

    return {
      llmView: {
        address: summary.address,
        label: summary.label,
        asOf: summary.asOf,
        totalUsd: summary.totalUsd,
        debtUsd: summary.debtUsd,
        chainCount: summary.chainCount,
        tokenCount: summary.tokenCount,
        positionCount: summary.positionCount,
        topChains: topChains.map(({ id, name, valueUsd, sharePct }) => ({
          id,
          name,
          valueUsd,
          sharePct,
        })),
        ...(otherChains.length > 0 ? { otherChainsUsd } : {}),
        failedChains: summary.failedChains,
        story: summary.story,
      },
      uiCard: {
        type: 'wallet-summary',
        title: summary.label,
        payload: summary,
      },
    };
  },
});
