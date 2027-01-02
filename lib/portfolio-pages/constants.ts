// Zero-dependency shared constants & union types for Folio pages.
// Safe to import in both client components and server-only modules without pulling zod or server logic.

export const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
export const ENS_NAME_RE = /^[a-zA-Z0-9-]{1,63}(?:\.[a-zA-Z0-9-]{1,63})*\.eth$/i;
export const TOKEN_SYMBOL_RE = /^[A-Z0-9._-]{1,16}$/;

export const PAGE_PALETTES = ['vivid', 'soft', 'fade', 'blend'] as const;
export type PagePalette = (typeof PAGE_PALETTES)[number];

export const PAGE_COLOR_MODES = ['auto', 'light', 'dark'] as const;
export type PageColorMode = (typeof PAGE_COLOR_MODES)[number];

export const PAGE_VISIBILITIES = ['draft', 'unlisted', 'public'] as const;
export type PageVisibility = (typeof PAGE_VISIBILITIES)[number];

export const ASSET_CATEGORIES = ['stablecoin', 'eth', 'btc', 'defi', 'other'] as const;
export type AssetCategory = (typeof ASSET_CATEGORIES)[number];

export const KPI_METRICS = [
  'total_net_worth',
  'total_debt',
  'chain_count',
  'token_count',
  'position_count',
  'top_holding_share',
  'top_chain_share',
  'stablecoin_share',
  'lowest_health_factor',
  'seven_day_change_pct',
  'wallet_age',
] as const;
export type KpiMetric = (typeof KPI_METRICS)[number];

export const SCOPED_KPI_METRICS = [
  ...KPI_METRICS,
  'filtered_value',
  'filtered_share',
] as const;
export type ScopedKpiMetric = (typeof SCOPED_KPI_METRICS)[number];

export const PAGE_BLOCK_TYPES = [
  'kpi-strip',
  'chain-strata',
  'trend-chart',
  'holdings-table',
  'defi-risk',
  'wallet-compare',
  'narrative',
  'allocation-breakdown',
  'watchlist-rules',
  'activity-feed',
  'market-benchmark',
  'token-chart',
] as const;
export type PageBlockType = (typeof PAGE_BLOCK_TYPES)[number];

export const MAX_PAGE_WALLETS = 3;
export const MAX_PAGE_BLOCKS = 10;
export const MAX_LENS_TOKENS = 4;
export const MAX_TOTAL_NARRATIVE_CHARS = 6000;
export const MAX_TREND_BLOCKS = 2;
export const MAX_TOKEN_CHART_BLOCKS = 2;
export const MAX_ACTIVITY_FEED_BLOCKS = 1;
export const MAX_MARKET_BENCHMARK_BLOCKS = 1;
export const MAX_SCOPED_PROTOCOLS = 6;
export const MAX_PATCH_OPS = 12;
