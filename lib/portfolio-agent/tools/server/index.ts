import 'server-only';

import type { AgentTool } from '@/lib/agent-core';
import type { PortfolioPageContext } from '../../context';
import type { WebSearchProvider } from '../../web-search-provider';
import { compareWalletsTool } from './compare-wallets';
import { defiRisksTool } from './defi-risks';
import { inspectHoldingsTool } from './inspect-holdings';
import {
  createOrReplacePortfolioPageTool,
  patchPortfolioPageTool,
} from './page-builder';
import { recentTransfersTool } from './recent-transfers';
import { tokenCoverageTool } from './token-coverage';
import { tokenPriceTool } from './token-price';
import { trendingWalletsTool } from './trending-wallets';
import { valueHistoryTool } from './value-history';
import { walletOverviewTool } from './wallet-overview';
import { createWebSearchTool, webSearchTool } from './web-search';

export function createPortfolioServerTools(options: {
  webSearchProvider?: WebSearchProvider;
} = {}): readonly AgentTool<PortfolioPageContext>[] {
  return [
    walletOverviewTool,
    inspectHoldingsTool,
    tokenPriceTool,
    defiRisksTool,
    valueHistoryTool,
    compareWalletsTool,
    tokenCoverageTool,
    recentTransfersTool,
    trendingWalletsTool,
    options.webSearchProvider ? createWebSearchTool(options.webSearchProvider) : webSearchTool,
    createOrReplacePortfolioPageTool,
    patchPortfolioPageTool,
  ];
}

export const portfolioServerTools: readonly AgentTool<PortfolioPageContext>[] =
  createPortfolioServerTools();

export {
  compareWalletsTool,
  createOrReplacePortfolioPageTool,
  createWebSearchTool,
  defiRisksTool,
  inspectHoldingsTool,
  patchPortfolioPageTool,
  recentTransfersTool,
  tokenCoverageTool,
  tokenPriceTool,
  trendingWalletsTool,
  valueHistoryTool,
  walletOverviewTool,
  webSearchTool,
};
