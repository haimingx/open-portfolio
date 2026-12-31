import 'server-only';

import { z } from 'zod';
import { defineServerTool } from '@/lib/agent-core';
import { getTrending } from '@/lib/trending';
import type { PortfolioPageContext } from '../../context';
import { sanitizeUntrustedLabel } from './shared';

const inputSchema = z.object({
  limit: z.number().int().min(1).max(10).default(6),
});

export const trendingWalletsTool = defineServerTool<
  z.infer<typeof inputSchema>,
  unknown,
  PortfolioPageContext
>({
  name: 'get_trending_wallets',
  description: 'Lists currently trending wallets viewed on Open Portfolio with their totals and top chains.',
  inputSchema,
  execute: async (input) => {
    const items = (await getTrending()).slice(0, input.limit);
    const wallets = items.map((item) => ({
      address: item.address,
      name: item.name ? sanitizeUntrustedLabel(item.name, 48) || null : null,
      totalUsd: Number(item.total.toFixed(2)),
      chainCount: item.chains,
      topChains: item.topChains.map((c) => sanitizeUntrustedLabel(c.name, 40) || c.id),
    }));

    return {
      llmView: { count: wallets.length, wallets },
      uiCard: {
        type: 'trending-wallets',
        title: 'Trending Wallets',
        payload: { wallets },
      },
    };
  },
});
