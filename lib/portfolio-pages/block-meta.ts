import {
  MAX_ACTIVITY_FEED_BLOCKS,
  MAX_MARKET_BENCHMARK_BLOCKS,
  MAX_TOKEN_CHART_BLOCKS,
  MAX_TREND_BLOCKS,
  type PageBlockType,
} from './constants';

export interface BlockMeta {
  readonly idPrefix: string;
  readonly defaultTitle: string;
  readonly requiresWallet: boolean;
  readonly usesTokenPrice: boolean;
  readonly supportsHalfSpan: boolean;
  readonly maxPerPage?: number;
  readonly placeholderHint: string;
}

/**
 * Compile-time exhaustive metadata table for all 12 Folio block types.
 * Zero runtime dependencies: consumed by spec validation, normalization,
 * lens entity checks, template placeholders, renderer pairing, and Studio UI.
 */
export const BLOCK_META: Record<PageBlockType, BlockMeta> = {
  'kpi-strip': {
    idPrefix: 'kpi',
    defaultTitle: 'KPI Strip',
    requiresWallet: true,
    usesTokenPrice: false,
    supportsHalfSpan: true,
    placeholderHint: 'Enter a wallet address above to compute live KPI metrics.',
  },
  'chain-strata': {
    idPrefix: 'strata',
    defaultTitle: 'Chain Strata',
    requiresWallet: true,
    usesTokenPrice: false,
    supportsHalfSpan: false,
    placeholderHint: 'Enter a wallet address above to visualize live multi-chain strata.',
  },
  'trend-chart': {
    idPrefix: 'trend',
    defaultTitle: '7-Day Trend',
    requiresWallet: true,
    usesTokenPrice: false,
    supportsHalfSpan: true,
    maxPerPage: MAX_TREND_BLOCKS,
    placeholderHint: 'Enter a wallet address above to plot the live 7-day portfolio valuation curve.',
  },
  'holdings-table': {
    idPrefix: 'holdings',
    defaultTitle: 'Holdings Table',
    requiresWallet: true,
    usesTokenPrice: false,
    supportsHalfSpan: false,
    placeholderHint: 'Enter a wallet address above to inspect live token and DeFi position holdings.',
  },
  'defi-risk': {
    idPrefix: 'risk',
    defaultTitle: 'DeFi Risk',
    requiresWallet: true,
    usesTokenPrice: false,
    supportsHalfSpan: false,
    placeholderHint: 'Enter a wallet address above to evaluate live DeFi debt, health factors, and concentration.',
  },
  'wallet-compare': {
    idPrefix: 'compare',
    defaultTitle: 'Wallet Comparison',
    requiresWallet: true,
    usesTokenPrice: false,
    supportsHalfSpan: false,
    placeholderHint: 'Enter two wallet addresses above to compare net worth, chain mix, and shared holdings.',
  },
  narrative: {
    idPrefix: 'notes',
    defaultTitle: 'Narrative',
    requiresWallet: false,
    usesTokenPrice: false,
    supportsHalfSpan: true,
    placeholderHint: 'Enter a wallet address above to populate live portfolio data.',
  },
  'allocation-breakdown': {
    idPrefix: 'alloc',
    defaultTitle: 'Allocation Breakdown',
    requiresWallet: true,
    usesTokenPrice: false,
    supportsHalfSpan: true,
    placeholderHint: 'Enter a wallet address above to break down live allocation shares.',
  },
  'watchlist-rules': {
    idPrefix: 'rules',
    defaultTitle: 'Watchlist Rules',
    requiresWallet: true,
    usesTokenPrice: false,
    supportsHalfSpan: true,
    placeholderHint: 'Enter a wallet address above to evaluate live policy guardrails and thresholds.',
  },
  'activity-feed': {
    idPrefix: 'activity',
    defaultTitle: 'Recent Activity',
    requiresWallet: true,
    usesTokenPrice: false,
    supportsHalfSpan: true,
    maxPerPage: MAX_ACTIVITY_FEED_BLOCKS,
    placeholderHint: 'Enter a wallet address above to stream recent verified on-chain transfers.',
  },
  'market-benchmark': {
    idPrefix: 'bench',
    defaultTitle: 'Market Benchmarks',
    requiresWallet: false,
    usesTokenPrice: true,
    supportsHalfSpan: true,
    maxPerPage: MAX_MARKET_BENCHMARK_BLOCKS,
    placeholderHint: 'Live market benchmarks load automatically without a wallet.',
  },
  'token-chart': {
    idPrefix: 'token',
    defaultTitle: 'Token Chart',
    requiresWallet: false,
    usesTokenPrice: true,
    supportsHalfSpan: true,
    maxPerPage: MAX_TOKEN_CHART_BLOCKS,
    placeholderHint: 'Live token trajectory loads automatically without a wallet.',
  },
};
