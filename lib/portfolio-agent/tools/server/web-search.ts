import 'server-only';

import { z } from 'zod';
import { defineServerTool, type AgentTool } from '@/lib/agent-core';
import type { PortfolioPageContext } from '../../context';
import {
  createDefaultWebSearchProvider,
  type WebSearchProvider,
} from '../../web-search-provider';

const inputSchema = z.object({
  query: z
    .string()
    .trim()
    .min(2)
    .max(160)
    .describe(
      'Focused web search query for off-chain crypto news, protocol updates, security incidents, governance, or project background.',
    ),
  contextSize: z
    .enum(['low', 'medium'])
    .optional()
    .default('low')
    .describe(
      'Search breadth: use "low" (default) for fast factual lookups, "medium" only for broader multi-source research.',
    ),
});

export function createWebSearchTool(
  provider?: WebSearchProvider,
): AgentTool<PortfolioPageContext> {
  return defineServerTool<z.infer<typeof inputSchema>, unknown, PortfolioPageContext>({
    name: 'web_search',
    description:
      'Search the public web for off-chain crypto context: recent protocol or token news, exploits/security incidents, network upgrades, governance proposals, or project background not available in Chaintable. NEVER use this tool for wallet balances, DeFi positions, transfers, or live token USD spot prices (use the Chaintable portfolio and token price tools instead).',
    inputSchema,
    execute: async (input, ctx) => {
      const activeProvider = provider ?? createDefaultWebSearchProvider();
      const response = await activeProvider.search({
        query: input.query,
        contextSize: input.contextSize ?? 'low',
        maxResults: 5,
        signal: ctx.abortSignal,
      });

      if (response.error || response.results.length === 0) {
        return {
          llmView: {
            query: response.query || input.query,
            count: 0,
            error: response.error ?? 'No reliable web sources found for this query.',
          },
        };
      }

      return {
        llmView: {
          query: response.query,
          count: response.results.length,
          results: response.results.map((item) => ({
            title: item.title,
            domain: item.domain,
            summary: item.summary,
          })),
        },
        uiCard: {
          type: 'web-sources',
          title: 'Web Sources',
          payload: {
            query: response.query,
            results: response.results.map((item) => ({
              title: item.title,
              domain: item.domain,
              url: item.url,
            })),
          },
        },
      };
    },
  });
}

export const webSearchTool: AgentTool<PortfolioPageContext> = createWebSearchTool();
