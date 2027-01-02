// Pure type-only resolved DTOs for custom Folio pages.
// Zero runtime code and zero server-only guard so client components can `import type` cleanly.

import type { Comparison } from '@/lib/compare';
import type { Others } from '@/lib/portfolio';
import type { Story } from '@/lib/story';
import type { ChainTotal, HistoryPoint } from '@/lib/types';
import type {
  HistorySummary,
  QueriedPositionRow,
  QueriedTokenRow,
} from './aggregate';
import type { PageBlockType, ScopedKpiMetric } from './constants';
import type {
  AllocationBreakdownBlock,
  BlockSpan,
  PageSpecV1,
  PageWallet,
  WatchlistOp,
} from './spec';

export type FolioDisplayMode = 'wallet' | 'compare' | 'market' | 'template-prompt';

export interface ResolvedFolioLens {
  effectiveSpec: PageSpecV1;
  isLensOverridden: boolean;
  isAddressOverridden: boolean;
  isTokenOverridden: boolean;
  lensError: string | null;
  activeAddresses: string[];
  activeTokens: string[];
}

export interface ResolvedWalletSummary {
  id: string;
  address: string;
  ensName: string | null;
  label: string | null;
  displayLabel: string;
  path: string;
  totalUsd: number;
  debtUsd: number;
  chainCount: number;
  age: string | null;
}

export interface ResolvedMastheadCompare {
  first: ResolvedWalletSummary;
  second: ResolvedWalletSummary;
  verdict: Comparison;
  firstCurve: HistoryPoint[];
  secondCurve: HistoryPoint[];
  firstLayers: ChainTotal[];
  firstOthers: Others | null;
  secondLayers: ChainTotal[];
  secondOthers: Others | null;
}

export interface ResolvedPageMasthead {
  title: string;
  subtitle: string | null;
  mode: PageSpecV1['hero']['mode'];
  scope: PageSpecV1['hero']['scope'];
  showCurve: boolean;
  displayMode: FolioDisplayMode;
  isLensOverridden: boolean;
  isAddressOverridden: boolean;
  isTokenOverridden: boolean;
  lensError: string | null;
  activeAddresses: string[];
  activeTokens: string[];
  defaultWallets: PageWallet[];
  defaultTokens: string[];
  hasWalletBlocks: boolean;
  requiresComparePair: boolean;
  hasTokenBlocks: boolean;
  primaryToken: ResolvedTokenChartBlock | ResolvedMarketBenchmarkItem | null;
  marketSymbols: string[];
  scopedProtocols: string[];
  generatedAt: number;
  totalUsd: number;
  debtUsd: number;
  tokensUsd: number;
  positionsUsd: number;
  chainCount: number;
  failedChains: string[];
  wallets: ResolvedWalletSummary[];
  story: Story | null;
  compare: ResolvedMastheadCompare | null;
  curvePoints: HistoryPoint[];
  // Underlying hero chain layers & others for compact mastheads and OG cards.
  heroLayers: ChainTotal[];
  heroOthers: Others | null;
}

export interface ResolvedKpiItem {
  key: string;
  metric: ScopedKpiMetric;
  label: string;
  formatted: string;
  sublabel?: string;
  tone?: 'default' | 'positive' | 'negative' | 'low' | 'critical';
}

export interface ResolvedKpiStripBlock {
  id: string;
  type: 'kpi-strip';
  title?: string;
  span?: BlockSpan;
  walletId: string;
  items: ResolvedKpiItem[];
}

export interface ResolvedChainStrataBlock {
  id: string;
  type: 'chain-strata';
  title?: string;
  walletId: string;
  variant: 'layers' | 'story' | 'bar';
  totalUsd: number;
  chains: ChainTotal[];
  layers: ChainTotal[];
  others: Others | null;
  story: Story | null;
}

export interface ResolvedTrendChartBlock {
  id: string;
  type: 'trend-chart';
  title?: string;
  span?: BlockSpan;
  walletId: string;
  points: HistoryPoint[];
  summary: HistorySummary | null;
}

export interface ResolvedHoldingsTableBlock {
  id: string;
  type: 'holdings-table';
  title?: string;
  walletId: string;
  kind: 'all' | 'tokens' | 'positions';
  filter: 'all' | 'unpriced' | 'dust';
  chainFilter: string | null;
  chainDisplayName: string | null;
  totalUsd: number;
  totalMatchedCount: number;
  tokens: QueriedTokenRow[];
  positions: QueriedPositionRow[];
  chainNames: Record<string, string>;
  chainLogos: Record<string, string | null>;
}

export interface ResolvedDebtPosition {
  key: string;
  protocol: string;
  chain: string;
  chainName: string;
  kind: string;
  netUsd: number;
  debtUsd: number;
  health: number | null;
  liquidationBufferPct: number | null;
  severity: 'critical' | 'low' | null;
  supplied: Array<{ symbol: string; valueUsd: number }>;
  borrowed: Array<{ symbol: string; valueUsd: number }>;
}

export interface ResolvedDefiRiskBlock {
  id: string;
  type: 'defi-risk';
  title?: string;
  walletId: string;
  chainFilter: string | null;
  showHealthySummary: boolean;
  totalUsd: number;
  totalDebtUsd: number;
  largestHolding: { name: string; valueUsd: number; sharePct: number } | null;
  largestChain: { id: string; name: string; sharePct: number } | null;
  criticalCount: number;
  lowHealthCount: number;
  unpricedCount: number;
  zeroPriceCount: number;
  failedChains: string[];
  debtPositions: ResolvedDebtPosition[];
}

export interface ResolvedCompareSide {
  id: string;
  address: string;
  path: string;
  label: string;
  totalUsd: number;
  debtUsd: number;
  debtRatioPct: number;
  chainCount: number;
  positionCount: number;
  criticalCount: number;
  lowHealthCount: number;
  failedChains: string[];
  age: string | null;
  topTokens: Array<{ symbol: string; valueUsd: number }>;
}

export interface ResolvedWalletCompareBlock {
  id: string;
  type: 'wallet-compare';
  title?: string;
  first: ResolvedCompareSide;
  second: ResolvedCompareSide;
  verdict: Comparison;
  sharedChains: string[];
  onlyFirstChains: string[];
  onlySecondChains: string[];
  sharedTokens: Array<{ symbol: string; firstValueUsd: number; secondValueUsd: number }>;
  onlyFirstTopTokens: Array<{ symbol: string; valueUsd: number }>;
  onlySecondTopTokens: Array<{ symbol: string; valueUsd: number }>;
}

export interface ResolvedNarrativeBlock {
  id: string;
  type: 'narrative';
  title?: string;
  span?: BlockSpan;
  tone: 'editorial' | 'callout';
  markdown: string;
}

export interface ResolvedAllocationItem {
  id: string;
  label: string;
  valueUsd: number;
  sharePct: number;
  itemCount: number;
  logoUrl?: string | null;
  isOther?: boolean;
}

export interface ResolvedAllocationBreakdownBlock {
  id: string;
  type: 'allocation-breakdown';
  title?: string;
  span?: BlockSpan;
  walletId: string;
  groupBy: AllocationBreakdownBlock['groupBy'];
  display: AllocationBreakdownBlock['display'];
  kind: AllocationBreakdownBlock['kind'];
  chainFilter: string | null;
  totalUsd: number;
  items: ResolvedAllocationItem[];
}

export interface ResolvedWatchlistRule {
  id: string;
  label: string;
  metric: ScopedKpiMetric;
  op: WatchlistOp;
  target: number;
  severity: 'warn' | 'critical';
  status: 'pass' | 'warn' | 'critical' | 'na';
  actualValue: number | null;
  actualDisplay: string;
  targetDisplay: string;
  scopeSummary?: string;
}

export interface ResolvedWatchlistRulesBlock {
  id: string;
  type: 'watchlist-rules';
  title?: string;
  span?: BlockSpan;
  rules: ResolvedWatchlistRule[];
  passCount: number;
  alertCount: number;
}

export interface ResolvedActivityTransfer {
  timestamp: string;
  direction: 'in' | 'out';
  tokenId: string;
  symbol: string | null;
  amount: string;
  counterparty: string;
  txHash: string;
  chain: string;
  logoUrl?: string | null;
  isUnverifiedToken?: boolean;
  shortTxHash: string;
  numericAmount?: number | null;
  valueUsd: number | null;
  unpriced?: boolean;
}

export interface ResolvedActivityFeedBlock {
  id: string;
  type: 'activity-feed';
  title?: string;
  span?: BlockSpan;
  walletId: string;
  chainFilter: string | null;
  chains: string[];
  chainLogos: Record<string, string | null>;
  direction: 'all' | 'in' | 'out';
  minUsd?: number;
  filteredNoiseCount: number;
  transfers: ResolvedActivityTransfer[];
  error?: string;
}

export interface ResolvedMarketBenchmarkItem {
  symbol: string;
  name: string;
  logoUrl: string | null;
  source: 'market' | 'cex' | 'onchain' | null;
  chainName: string | null;
  priceUsd: number | null;
  price24hAgoUsd: number | null;
  change24hUsd: number | null;
  change24hPct: number | null;
  updatedAt: string | null;
  highUsd: number | null;
  lowUsd: number | null;
  points7d: Array<{ time: string; value: number }>;
  unavailable?: boolean;
}

export interface ResolvedMarketBenchmarkBlock {
  id: string;
  type: 'market-benchmark';
  title?: string;
  span?: BlockSpan;
  includeTrend: boolean;
  items: ResolvedMarketBenchmarkItem[];
}

export interface ResolvedTokenChartBlock {
  id: string;
  type: 'token-chart';
  title?: string;
  span?: BlockSpan;
  symbol: string;
  name: string;
  logoUrl: string | null;
  source: 'market' | 'cex' | 'onchain' | null;
  chainName: string | null;
  priceUsd: number | null;
  price24hAgoUsd: number | null;
  change24hUsd: number | null;
  change24hPct: number | null;
  updatedAt: string | null;
  highUsd: number | null;
  lowUsd: number | null;
  points7d: Array<{ time: string; value: number }>;
  unavailable?: boolean;
}

export interface ResolvedTemplatePlaceholderBlock {
  id: string;
  type: 'template-placeholder';
  originalType: PageBlockType;
  title?: string;
  span?: BlockSpan;
  description: string;
}

export type ResolvedPageBlock =
  | ResolvedKpiStripBlock
  | ResolvedChainStrataBlock
  | ResolvedTrendChartBlock
  | ResolvedHoldingsTableBlock
  | ResolvedDefiRiskBlock
  | ResolvedWalletCompareBlock
  | ResolvedNarrativeBlock
  | ResolvedAllocationBreakdownBlock
  | ResolvedWatchlistRulesBlock
  | ResolvedActivityFeedBlock
  | ResolvedMarketBenchmarkBlock
  | ResolvedTokenChartBlock
  | ResolvedTemplatePlaceholderBlock;

export interface ResolvedPortfolioPageData {
  masthead: ResolvedPageMasthead;
  blocks: ResolvedPageBlock[];
  resolvedAt: number;
}
