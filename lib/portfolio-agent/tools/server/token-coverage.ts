import 'server-only';

import { z } from 'zod';
import { defineServerTool } from '@/lib/agent-core';
import { COUNTED_RULE } from '@/lib/constants';
import { getCoverage, searchTokens } from '@/lib/coverage';
import type { PortfolioPageContext } from '../../context';
import { sanitizeSymbol, sanitizeUntrustedLabel } from './shared';

const inputSchema = z.object({
  query: z.string().trim().min(1).describe('Token symbol (e.g. USDC) or contract address prefix (0x...).'),
  limit: z.number().int().min(1).max(20).default(10),
});

export const tokenCoverageTool = defineServerTool<
  z.infer<typeof inputSchema>,
  unknown,
  PortfolioPageContext
>({
  name: 'check_token_coverage',
  description:
    'Checks whether a token symbol or contract address is in Open Portfolio’s counted allowlist and lists supported chains (allowlist eligibility only, no prices; use get_token_price for live prices).',
  inputSchema,
  execute: async (input) => {
    const coverage = await getCoverage();
    const { matches, total } = searchTokens(coverage.tokens, input.query, input.limit);

    const payload = {
      query: input.query,
      matchedCount: total,
      countedRule: COUNTED_RULE,
      supportedChainCount: coverage.chains.length,
      supportedProtocolCount: coverage.protocols.length,
      matches: matches.map((m) => ({
        symbol: sanitizeSymbol(m.symbol),
        chain: m.chain,
        chainName: sanitizeUntrustedLabel(m.chainName, 40) || m.chain,
        tokenId: m.id,
      })),
    };

    return {
      llmView: payload,
      uiCard: {
        type: 'coverage-check',
        title: `Coverage: ${input.query}`,
        payload,
      },
    };
  },
});
