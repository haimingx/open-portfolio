'use client';

import {
  createCardRegistry,
  type AgentCardPart,
  type CardRegistry,
} from '@/lib/agent-core/client';
import { formatCompactMoney, formatMoney, shortAddress } from '@/lib/format';
import { safeExternalHttpsUrl } from '@/lib/safe-url';
import { ActivityFeedBlock } from '@/components/portfolio-blocks/activity-feed-block';
import { ChainStrataBar } from '@/components/portfolio-blocks/chain-strata-block';
import { DefiRiskBlock } from '@/components/portfolio-blocks/defi-risk-block';
import { HoldingsTableBlock } from '@/components/portfolio-blocks/holdings-table-block';
import {
  BlockFrame,
  BlockSummaryStat,
  BlockSummaryStrip,
  formatIsoDay,
  formatIsoStamp,
  safeWalletSegment,
} from '@/components/portfolio-blocks/primitives';
import type { SparklinePoint } from '@/components/portfolio-blocks/sparkline';
import { TokenChartBlock } from '@/components/portfolio-blocks/token-chart-block';
import { TrendChartBlock } from '@/components/portfolio-blocks/trend-chart-block';
import { WalletCompareBlock } from '@/components/portfolio-blocks/wallet-compare-block';
import {
  PageDraftCard as InlinePageDraftCard,
  type PageDraftCardPayload,
} from '@/components/portfolio-blocks/page-draft-card';
import type { InlinePreviewEntry, PageStudioPageSummary } from '@/components/agent/use-page-studio';

export type { PageDraftCardPayload };

export interface CardInteractionCallbacks {
  currentWalletAddress?: string | null;
  activeStudioPageId?: string | null;
  highlightedFolioId?: string | null;
  getHydratedPage?: (pageId: string) => PageStudioPageSummary | null;
  expandedInlineIds?: Record<string, boolean>;
  inlinePreviews?: Record<string, InlinePreviewEntry>;
  onToggleInlinePreview?: (pageId: string) => void;
  onRetryInlinePreview?: (pageId: string) => void;
  onPublishInlineBrief?: (pageId: string) => void;
  onRestoreInlineFolio?: (pageId: string) => void;
  onFocusItem?: (kind: 'token' | 'position', key: string) => void;
  onFilterChain?: (chain: string | null) => void;
}

interface WalletSummaryPayload {
  address: string;
  label?: string;
  path?: string;
  asOf?: string;
  totalUsd?: number;
  debtUsd?: number;
  chainCount?: number;
  topChains?: Array<{ id: string; name: string; valueUsd: number; sharePct: number }>;
  story?: { age: string; firstActiveYear: number } | null;
}

interface HoldingsPayload {
  filter?: 'all' | 'unpriced' | 'dust';
  chainFilter?: string | null;
  totalMatchedCount?: number;
  shownTotalUsd?: number;
  tokens?: Array<{
    key: string;
    symbol: string;
    chains?: string[];
    amount?: number;
    valueUsd: number;
    sharePct?: number;
    logoUrl?: string | null;
    unpriced?: boolean;
  }>;
  positions?: Array<{
    key: string;
    protocol: string;
    chain: string;
    netUsd: number;
    debtUsd?: number;
    health?: number | null;
    sharePct?: number;
    protocolLogoUrl?: string | null;
  }>;
}

interface RiskAlertPayload {
  totalDebtUsd?: number;
  largestHolding?: { name: string; valueUsd: number; sharePct: number } | null;
  largestChain?: { name: string; sharePct: number } | null;
  criticalCount?: number;
  lowHealthCount?: number;
  unpricedCount?: number;
  zeroPriceCount?: number;
  debtPositions?: Array<{
    key: string;
    protocol: string;
    chain: string;
    debtUsd: number;
    health: number | null;
    liquidationBufferPct?: number | null;
    severity: 'critical' | 'low' | null;
    supplied?: Array<{ symbol: string; valueUsd: number }>;
    borrowed?: Array<{ symbol: string; valueUsd: number }>;
  }>;
}

interface ValueTrendPayload {
  startTime?: string;
  endTime?: string;
  startUsd?: number;
  endUsd?: number;
  deltaUsd?: number;
  deltaPct?: number | null;
  high?: { time: string; valueUsd: number };
  low?: { time: string; valueUsd: number };
  maxDrawdownPct?: number;
  points?: Array<{ time?: string; t?: string; value?: number } | number>;
}

interface WalletComparePayload {
  first?: {
    path?: string;
    address?: string;
    label?: string;
    totalUsd?: number;
    debtUsd?: number;
    chainCount?: number;
    criticalCount?: number;
    lowHealthCount?: number;
    age?: string | null;
  };
  second?: {
    path?: string;
    address?: string;
    label?: string;
    totalUsd?: number;
    debtUsd?: number;
    chainCount?: number;
    criticalCount?: number;
    lowHealthCount?: number;
    age?: string | null;
  };
  verdict?: { value?: number };
  sharedChains?: string[];
  sharedTokens?: Array<{ symbol: string; firstValueUsd: number; secondValueUsd: number }>;
}

interface CoverageCheckPayload {
  query?: string;
  matchedCount?: number;
  matches?: Array<{ symbol: string; chainName: string; chain: string }>;
}

interface TransferListPayload {
  chain?: string;
  chains?: string[];
  chainLogos?: Record<string, string | null>;
  filteredNoiseCount?: number;
  error?: string;
  transfers?: Array<{
    chain?: string;
    timestamp: string;
    direction: 'in' | 'out';
    symbol: string | null;
    logoUrl?: string | null;
    tokenId: string;
    amount: string;
    numericAmount?: number | null;
    valueUsd?: number | null;
    unpriced?: boolean;
    counterparty: string;
    txHash?: string;
    shortTxHash?: string;
  }>;
}

interface TrendingWalletsPayload {
  wallets?: Array<{ address: string; name: string | null; totalUsd: number; chainCount: number }>;
}

interface TokenPriceCardPayload {
  symbol?: string;
  name?: string;
  chain?: string | null;
  chainName?: string | null;
  logoUrl?: string | null;
  source?: 'market' | 'cex' | 'onchain';
  priceUsd?: number;
  price24hAgoUsd?: number | null;
  change24hUsd?: number | null;
  change24hPct?: number | null;
  updatedAt?: string | null;
  exchanges?: string[];
  history7d?: {
    highUsd: number;
    lowUsd: number;
    volume24h: number | null;
    points: Array<{ time?: string; t?: string; close?: number; value?: number } | number>;
  };
  walletHolding?: {
    amount: number;
    valueUsd: number;
    chains: string[];
  } | null;
}

interface WebSourcesPayload {
  query?: string;
  results?: Array<{
    title: string;
    domain: string;
    url: string;
    publishedAt?: string;
  }>;
}

export function createPortfolioCardRegistry(callbacks: CardInteractionCallbacks): CardRegistry {
  const normalizedCurrentWallet = callbacks.currentWalletAddress?.trim().toLowerCase() || null;

  const WalletSummaryCard = ({ card }: { card: AgentCardPart<WalletSummaryPayload> }) => {
    const p = card.payload ?? {};
    const chains = p.topChains ?? [];
    const chainCount = p.chainCount ?? chains.length;
    const stampTitle = formatIsoStamp(p.asOf);
    const hasDebt = typeof p.debtUsd === 'number' && p.debtUsd > 0;
    const cardAddress = p.address?.trim().toLowerCase() || null;
    const isCurrentWallet = Boolean(
      normalizedCurrentWallet && cardAddress && normalizedCurrentWallet === cardAddress,
    );
    const walletSeg = safeWalletSegment(p.path) ?? safeWalletSegment(p.address);
    const walletHref = !isCurrentWallet && walletSeg ? `/${encodeURIComponent(walletSeg)}` : null;

    return (
      <BlockFrame
        density="card"
        cardType="wallet-summary"
        title={card.title ?? p.label ?? 'Wallet Summary'}
        meta={`${chainCount} ${chainCount === 1 ? 'chain' : 'chains'}`}
        metaTitle={stampTitle}
      >
        <div className="agent-card-hero">
          <span className="agent-card-hero-main">
            <span className="agent-card-hero-val">
              {typeof p.totalUsd === 'number' ? formatMoney(p.totalUsd) : '—'}
            </span>
            {hasDebt && (
              <span className="agent-card-hero-note">
                Net of {formatCompactMoney(p.debtUsd!)} debt
              </span>
            )}
          </span>
        </div>
        {chains.length > 0 && (
          <ChainStrataBar
            chains={chains}
            density="card"
            maxLegendItems={4}
            onSelectChain={callbacks.onFilterChain ? (chainId) => callbacks.onFilterChain?.(chainId) : undefined}
          />
        )}
        <BlockSummaryStrip
          action={
            walletHref ? (
              <a
                href={walletHref}
                target="_blank"
                rel="noopener noreferrer"
                className="agent-card-action-link"
              >
                Open wallet ↗
              </a>
            ) : undefined
          }
        >
          <BlockSummaryStat label="Chains" value={chainCount} />
          {p.story && (
            <BlockSummaryStat
              label="On-chain age"
              value={`${p.story.age} (${p.story.firstActiveYear})`}
            />
          )}
        </BlockSummaryStrip>
      </BlockFrame>
    );
  };

  const HoldingsListCard = ({ card }: { card: AgentCardPart<HoldingsPayload> }) => {
    const p = card.payload ?? {};
    return (
      <HoldingsTableBlock
        density="card"
        title={card.title ?? 'Holdings'}
        filter={p.filter ?? 'all'}
        chainFilter={p.chainFilter ?? null}
        totalMatchedCount={p.totalMatchedCount}
        shownTotalUsd={p.shownTotalUsd}
        tokens={p.tokens ?? []}
        positions={p.positions ?? []}
        onFocusItem={callbacks.onFocusItem}
      />
    );
  };

  const RiskAlertCard = ({ card }: { card: AgentCardPart<RiskAlertPayload> }) => {
    const p = card.payload ?? {};
    return (
      <DefiRiskBlock
        density="card"
        title={card.title ?? 'Risk Diagnosis'}
        totalDebtUsd={p.totalDebtUsd}
        largestHolding={p.largestHolding}
        largestChain={p.largestChain}
        criticalCount={p.criticalCount}
        lowHealthCount={p.lowHealthCount}
        unpricedCount={p.unpricedCount}
        zeroPriceCount={p.zeroPriceCount}
        debtPositions={p.debtPositions ?? []}
        onFocusPosition={
          callbacks.onFocusItem ? (key) => callbacks.onFocusItem?.('position', key) : undefined
        }
      />
    );
  };

  const ValueTrendCard = ({ card }: { card: AgentCardPart<ValueTrendPayload> }) => {
    const p = card.payload ?? {};
    const sparkPoints: SparklinePoint[] = (p.points ?? [])
      .map((pt) => {
        if (typeof pt === 'number') return Number.isFinite(pt) ? { value: pt } : null;
        if (typeof pt.value !== 'number' || !Number.isFinite(pt.value)) return null;
        return { value: pt.value, time: pt.time ?? pt.t ?? null };
      })
      .filter((pt): pt is SparklinePoint => pt !== null);

    return (
      <TrendChartBlock
        density="card"
        title={card.title ?? 'Portfolio Value'}
        points={sparkPoints}
        startTime={p.startTime}
        endTime={p.endTime}
        startUsd={p.startUsd}
        endUsd={p.endUsd}
        deltaUsd={p.deltaUsd}
        deltaPct={p.deltaPct}
        highUsd={p.high?.valueUsd}
        lowUsd={p.low?.valueUsd}
        maxDrawdownPct={p.maxDrawdownPct}
      />
    );
  };

  const WalletCompareCard = ({ card }: { card: AgentCardPart<WalletComparePayload> }) => {
    const p = card.payload ?? {};
    return (
      <WalletCompareBlock
        density="card"
        title={card.title ?? 'Wallet Comparison'}
        first={p.first}
        second={p.second}
        sharedChains={p.sharedChains ?? []}
        sharedTokens={p.sharedTokens ?? []}
      />
    );
  };

  const PageDraftCard = ({ card }: { card: AgentCardPart<PageDraftCardPayload> }) => {
    const pageId = card.payload?.pageId ?? null;
    const hydratedPage = pageId ? (callbacks.getHydratedPage?.(pageId) ?? null) : null;
    const isViewingInStudio = Boolean(
      pageId && callbacks.activeStudioPageId && callbacks.activeStudioPageId === pageId,
    );
    const isHighlighted = Boolean(
      pageId && callbacks.highlightedFolioId && callbacks.highlightedFolioId === pageId,
    );
    const isPreviewOpen = Boolean(pageId && callbacks.expandedInlineIds?.[pageId]);
    const inlinePreview = pageId ? (callbacks.inlinePreviews?.[pageId] ?? null) : null;

    return (
      <InlinePageDraftCard
        card={card}
        hydratedPage={hydratedPage}
        isViewingInStudio={isViewingInStudio}
        isHighlighted={isHighlighted}
        isPreviewOpen={isPreviewOpen}
        onTogglePreview={callbacks.onToggleInlinePreview}
        inlinePreview={inlinePreview}
        onRetryPreview={callbacks.onRetryInlinePreview}
        onPublish={callbacks.onPublishInlineBrief}
        onRestore={callbacks.onRestoreInlineFolio}
      />
    );
  };

  const CoverageCheckCard = ({ card }: { card: AgentCardPart<CoverageCheckPayload> }) => {
    const p = card.payload ?? {};
    const matches = p.matches ?? [];
    const shown = matches.slice(0, 6);
    const total = p.matchedCount ?? matches.length;
    const extraCount = Math.max(0, total - shown.length);
    const coverageHref = p.query ? `/coverage?q=${encodeURIComponent(p.query)}` : '/coverage';
    return (
      <BlockFrame
        density="card"
        cardType="coverage-check"
        title={card.title ?? 'Coverage Check'}
        meta={total > 0 ? `Counted · ${total} ${total === 1 ? 'match' : 'matches'}` : 'Not counted'}
      >
        <div className="agent-card-body">
          {shown.length === 0 ? (
            <div className="agent-card-row">
              <span className="agent-card-muted">No allowlisted matches found for “{p.query}”.</span>
            </div>
          ) : (
            shown.map((m, idx) => (
              <div className="agent-card-row" key={`${m.chain}:${m.symbol}:${idx}`}>
                <span className="agent-card-strong">{m.symbol}</span>
                <span className="agent-card-muted">{m.chainName}</span>
              </div>
            ))
          )}
        </div>
        <div className="agent-card-summary">
          <span className="agent-card-muted">
            {extraCount > 0 ? `+${extraCount} more listed` : 'Allowlist lookup'}
          </span>
          <a
            href={coverageHref}
            target="_blank"
            rel="noopener noreferrer"
            className="agent-card-action-link"
          >
            Browse full coverage ↗
          </a>
        </div>
      </BlockFrame>
    );
  };

  const TransferListCard = ({ card }: { card: AgentCardPart<TransferListPayload> }) => (
    <ActivityFeedBlock
      density="card"
      title="Recent Transfers"
      chains={card.payload?.chains}
      chain={card.payload?.chain}
      chainLogos={card.payload?.chainLogos}
      filteredNoiseCount={card.payload?.filteredNoiseCount ?? 0}
      error={card.payload?.error}
      transfers={card.payload?.transfers ?? []}
    />
  );

  const TrendingWalletsCard = ({ card }: { card: AgentCardPart<TrendingWalletsPayload> }) => {
    const wallets = card.payload?.wallets ?? [];
    return (
      <BlockFrame
        density="card"
        cardType="trending-wallets"
        title={card.title ?? 'Trending Wallets'}
        meta={`${wallets.length} ${wallets.length === 1 ? 'wallet' : 'wallets'}`}
      >
        <div className="agent-card-body">
          {wallets.length === 0 ? (
            <div className="agent-card-row">
              <span className="agent-card-muted">No trending wallets available right now.</span>
            </div>
          ) : (
            wallets.map((w, idx) => {
              const targetSeg = safeWalletSegment(w.name) ?? safeWalletSegment(w.address);
              const content = (
                <>
                  <span className="agent-card-entity">
                    <span className="agent-card-rank">{idx + 1}</span>
                    <span className="agent-card-entity-text">
                      <span className="agent-card-strong">
                        {w.name ?? shortAddress(w.address)}
                      </span>
                      <span className="agent-card-muted">
                        {' '}
                        · {w.chainCount} {w.chainCount === 1 ? 'chain' : 'chains'}
                      </span>
                    </span>
                  </span>
                  <span className="agent-card-right">
                    <span className="agent-card-num">{formatCompactMoney(w.totalUsd)}</span>
                    {targetSeg && (
                      <span className="agent-card-ext-arrow" aria-hidden="true">
                        ↗
                      </span>
                    )}
                  </span>
                </>
              );

              if (!targetSeg) {
                return (
                  <div key={w.address} className="agent-card-row">
                    {content}
                  </div>
                );
              }

              return (
                <a
                  key={w.address}
                  href={`/${encodeURIComponent(targetSeg)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="agent-card-row-btn"
                >
                  {content}
                </a>
              );
            })
          )}
        </div>
      </BlockFrame>
    );
  };

  const TokenPriceCard = ({ card }: { card: AgentCardPart<TokenPriceCardPayload> }) => {
    const p = card.payload ?? {};
    const symbol = p.symbol ?? 'TOKEN';
    const points7d = (p.history7d?.points ?? [])
      .map((pt) => {
        if (typeof pt === 'number') return Number.isFinite(pt) ? { value: pt, time: '' } : null;
        const val = typeof pt.close === 'number' ? pt.close : pt.value;
        if (typeof val !== 'number' || !Number.isFinite(val)) return null;
        return { value: val, time: pt.time ?? pt.t ?? '' };
      })
      .filter((pt): pt is { value: number; time: string } => pt !== null);

    return (
      <TokenChartBlock
        density="card"
        block={{
          id: card.cardId,
          type: 'token-chart',
          symbol,
          name: p.name ?? symbol,
          logoUrl: p.logoUrl ?? null,
          source: p.source ?? null,
          chainName: p.chainName ?? null,
          priceUsd: typeof p.priceUsd === 'number' ? p.priceUsd : null,
          price24hAgoUsd: typeof p.price24hAgoUsd === 'number' ? p.price24hAgoUsd : null,
          change24hUsd: typeof p.change24hUsd === 'number' ? p.change24hUsd : null,
          change24hPct: typeof p.change24hPct === 'number' ? p.change24hPct : null,
          lowUsd: typeof p.history7d?.lowUsd === 'number' ? p.history7d.lowUsd : null,
          highUsd: typeof p.history7d?.highUsd === 'number' ? p.history7d.highUsd : null,
          updatedAt: p.updatedAt ?? null,
          points7d,
        }}
        chainDisplayName={p.chainName ?? p.chain ?? null}
        walletHolding={p.walletHolding ?? null}
        exchanges={p.exchanges ?? null}
      />
    );
  };

  const WebSourcesCard = ({ card }: { card: AgentCardPart<WebSourcesPayload> }) => {
    const rawResults = card.payload?.results ?? [];
    const safeResults = rawResults
      .map((item) => {
        const safeUrl = safeExternalHttpsUrl(item.url);
        if (!safeUrl) return null;
        const domain = (item.domain || new URL(safeUrl).hostname.replace(/^www\./i, '')).trim();
        const title = (item.title || domain).trim();
        const dateLabel = formatIsoDay(item.publishedAt);
        return { title, domain, url: safeUrl, dateLabel };
      })
      .filter(
        (
          item,
        ): item is { title: string; domain: string; url: string; dateLabel: string | undefined } =>
          item !== null,
      );

    if (safeResults.length === 0) return null;

    return (
      <BlockFrame
        density="card"
        cardType="web-sources"
        title={card.title ?? 'Web Sources'}
        meta={`${safeResults.length} ${safeResults.length === 1 ? 'result' : 'results'}`}
      >
        <div className="agent-sources-grid">
          {safeResults.map((item) => (
            <a
              key={item.url}
              href={item.url}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="agent-card-row-btn agent-source-row"
            >
              <span className="agent-source-main">
                <span className="agent-source-title">{item.title}</span>
                <span className="agent-source-domain agent-mono">
                  {item.domain}
                  {item.dateLabel ? ` · ${item.dateLabel}` : ''}
                </span>
              </span>
              <span className="agent-source-arrow" aria-hidden="true">
                ↗
              </span>
            </a>
          ))}
        </div>
      </BlockFrame>
    );
  };

  return createCardRegistry({
    'wallet-summary': WalletSummaryCard,
    'holdings-list': HoldingsListCard,
    'token-price': TokenPriceCard,
    'risk-alert': RiskAlertCard,
    'value-trend': ValueTrendCard,
    'wallet-compare': WalletCompareCard,
    'page-draft': PageDraftCard,
    'coverage-check': CoverageCheckCard,
    'transfer-list': TransferListCard,
    'trending-wallets': TrendingWalletsCard,
    'web-sources': WebSourcesCard,
  });
}
