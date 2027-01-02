'use client';

import { useState } from 'react';
import {
  createCardRegistry,
  type AgentCardPart,
  type CardRegistry,
} from '@/lib/agent-core/client';
import {
  formatCompactMoney,
  formatMoney,
  formatPrice,
  shortAddress,
  smallAmountParts,
} from '@/lib/format';
import { parseUtcDateMs } from '@/lib/portfolio-agent/context';
import { safeExternalHttpsUrl } from '@/lib/safe-url';
import { Price } from '@/components/price';
import { ChainStrataBar } from '@/components/portfolio-blocks/chain-strata-block';
import { DefiRiskBlock } from '@/components/portfolio-blocks/defi-risk-block';
import { HoldingsTableBlock } from '@/components/portfolio-blocks/holdings-table-block';
import {
  AssetBadge,
  BlockFrame,
  BlockSummaryStat,
  BlockSummaryStrip,
  CompactHoldingAmount,
  formatChainName,
  formatCompactHoldingText,
  formatIsoDay,
  formatIsoStamp,
  formatSignedPct,
  safeWalletSegment,
  UnpricedDash,
} from '@/components/portfolio-blocks/primitives';
import {
  EditorialSparkline,
  formatSparkDayUtc,
  type SparklinePoint,
  type SparklineScrubState,
} from '@/components/portfolio-blocks/sparkline';
import { TrendChartBlock } from '@/components/portfolio-blocks/trend-chart-block';
import { WalletCompareBlock } from '@/components/portfolio-blocks/wallet-compare-block';
import { explorerTxUrl } from './explorer';

export interface CardInteractionCallbacks {
  currentWalletAddress?: string | null;
  onFocusItem?: (kind: 'token' | 'position', key: string) => void;
  onFilterChain?: (chain: string | null) => void;
  onNavigateWallet?: (wallet: string) => void;
  onNavigateCompare?: (first: string, second: string) => void;
  onOpenPageStudio?: (pageId: string, slug?: string) => void;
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
  filteredNoiseCount?: number;
  error?: string;
  transfers?: Array<{
    chain?: string;
    timestamp: string;
    direction: 'in' | 'out';
    symbol: string | null;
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

export interface PageDraftCardPayload {
  pageId?: string;
  slug?: string;
  revision?: number;
  visibility?: 'draft' | 'unlisted' | 'public';
  title?: string;
  palette?: string;
  walletCount?: number;
  wallets?: Array<{ id?: string; label?: string; address?: string }>;
  blocks?: Array<{ id?: string; type: string; title?: string }>;
}

const BLOCK_TYPE_LABELS: Record<string, string> = {
  'kpi-strip': 'KPI Strip',
  'chain-strata': 'Chain Strata',
  'trend-chart': '7D Trend',
  'holdings-table': 'Holdings',
  'defi-risk': 'DeFi Risk',
  'wallet-compare': 'Compare',
  narrative: 'Narrative',
};

function formatTransferTimestamp(iso?: string | null): string {
  const ts = parseUtcDateMs(iso);
  if (ts === null) return '';
  const d = new Date(ts);
  const yyyy = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mo}-${day} ${hh}:${mm} UTC`;
}

function normalizeFullTxHash(txHash?: string): string {
  const raw = (txHash ?? '').trim();
  if (!raw) return '';
  if (/^[a-fA-F0-9]{64}$/.test(raw)) return `0x${raw}`;
  return raw;
}

function formatDisplayTxHash(txHash?: string, shortTxHash?: string): string {
  const normalized = normalizeFullTxHash(txHash);
  if (normalized.startsWith('0x') && normalized.length > 14) {
    return `${normalized.slice(0, 8)}…${normalized.slice(-4)}`;
  }
  const short = (shortTxHash ?? '').trim();
  if (!short) return normalized;
  if (!short.startsWith('0x') && /^[a-fA-F0-9]{4,}/.test(short)) {
    return `0x${short}`;
  }
  return short;
}

function parseNumericTransferAmount(raw: string): number | null {
  const cleaned = raw.trim().replace(/,/g, '');
  if (!cleaned || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function formatTransferAmount(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '0';
  if (/^[+-]?\d+(?:\.\d+)?e[+-]\d+$/i.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) {
      if (num === 0) return '0';
      const tiny = smallAmountParts(num);
      if (tiny) return tiny.full;
      const abs = Math.abs(num);
      const sign = num < 0 ? '−' : '';
      if (abs >= 1_000) return num.toLocaleString('en-US', { maximumFractionDigits: 2 });
      if (abs >= 1) return num.toLocaleString('en-US', { maximumFractionDigits: 4 });
      return `${sign}${abs.toFixed(6).replace(/\.?0+$/, '')}`;
    }
  }
  return trimmed;
}

function TransferAmount({
  amount,
  numericAmount,
}: {
  amount: string;
  numericAmount?: number | null;
}) {
  const parsedNum =
    typeof numericAmount === 'number' && Number.isFinite(numericAmount)
      ? numericAmount
      : parseNumericTransferAmount(amount);
  if (parsedNum !== null) {
    const parts = smallAmountParts(parsedNum);
    if (parts) {
      return (
        <span className="agent-tx-amt" title={parts.full}>
          <span aria-hidden="true">
            {parts.lead}
            <sub className="zeros">{parts.zeros}</sub>
            {parts.tail}
          </span>
          <span className="sr-status">{parts.full}</span>
        </span>
      );
    }
  }
  return <span className="agent-tx-amt">{formatTransferAmount(amount)}</span>;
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
        title={card.title ?? '7-Day Trend'}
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
    const p = card.payload ?? {};
    const title = p.title ?? card.title ?? 'Portfolio Page Draft';
    const walletCount = p.walletCount ?? p.wallets?.length ?? 1;
    const blocks = p.blocks ?? [];
    const statusLabel =
      p.visibility === 'public'
        ? 'Live'
        : p.visibility === 'unlisted'
          ? 'Unlisted'
          : 'Draft';
    const metaLabel = `${walletCount} ${walletCount === 1 ? 'wallet' : 'wallets'} · ${statusLabel}`;

    return (
      <BlockFrame density="card" cardType="page-draft" title={title} meta={metaLabel}>
        {blocks.length > 0 && (
          <div className="pb-draft-chips" aria-label="Included blocks">
            {blocks.map((block, idx) => (
              <span key={block.id ?? `${block.type}-${idx}`} className="pb-draft-chip">
                {block.title || BLOCK_TYPE_LABELS[block.type] || block.type}
              </span>
            ))}
          </div>
        )}
        <BlockSummaryStrip
          action={
            <button
              type="button"
              className="pb-draft-open-btn"
              disabled={!p.pageId}
              onClick={() => {
                if (p.pageId) {
                  callbacks.onOpenPageStudio?.(p.pageId, p.slug);
                }
              }}
            >
              Open Studio
            </button>
          }
        >
          <span className="agent-card-muted">
            {blocks.length} {blocks.length === 1 ? 'block' : 'blocks'}
            {typeof p.revision === 'number' ? ` · Rev ${p.revision}` : ''}
          </span>
        </BlockSummaryStrip>
      </BlockFrame>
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

  const TransferListCard = ({ card }: { card: AgentCardPart<TransferListPayload> }) => {
    const [expanded, setExpanded] = useState(false);
    const transfers = card.payload?.transfers ?? [];
    const total = transfers.length;
    const visible = expanded ? transfers : transfers.slice(0, 6);

    const rawChains =
      card.payload?.chains && card.payload.chains.length > 0
        ? card.payload.chains
        : card.payload?.chain
          ? card.payload.chain
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : [];
    const multiChain = rawChains.length > 1;
    const defaultChain = rawChains.length === 1 ? rawChains[0] : undefined;
    const chainLabel =
      rawChains.length > 1
        ? `${rawChains.length} chains`
        : rawChains.length === 1
          ? formatChainName(rawChains[0])
          : '';
    const countLabel =
      total > 6 && !expanded
        ? `6 of ${total} txs`
        : `${total} ${total === 1 ? 'tx' : 'txs'}`;
    const metaLabel = chainLabel ? `${chainLabel} · ${countLabel}` : countLabel;
    const filteredNoise =
      typeof card.payload?.filteredNoiseCount === 'number' && card.payload.filteredNoiseCount > 0
        ? card.payload.filteredNoiseCount
        : 0;
    const showFooter = filteredNoise > 0 || total > 6;

    return (
      <BlockFrame
        density="card"
        cardType="transfer-list"
        title="Recent Transfers"
        meta={metaLabel}
      >
        <div className="agent-card-body">
          {card.payload?.error ? (
            <div className="agent-card-row">
              <span className="agent-card-muted">{card.payload.error}</span>
            </div>
          ) : total === 0 ? (
            <div className="agent-card-row">
              <span className="agent-card-muted">No recent transfers returned.</span>
            </div>
          ) : (
            visible.map((t, idx) => {
              const txChain = t.chain ?? defaultChain;
              const timeLabel = formatTransferTimestamp(t.timestamp);
              const fullUtcTitle = formatIsoStamp(t.timestamp) ?? t.timestamp;
              const normalizedHash = normalizeFullTxHash(t.txHash);
              const displayHash = formatDisplayTxHash(t.txHash, t.shortTxHash);
              const txUrl = explorerTxUrl(txChain, normalizedHash);
              const peer = t.counterparty ? shortAddress(t.counterparty) : '';
              const showChainInSub = multiChain && Boolean(t.chain);

              return (
                <div className="agent-tx-row" key={`${t.txHash ?? t.timestamp}:${idx}`}>
                  <span className="agent-tx-dir">
                    {t.direction === 'in' ? 'In' : 'Out'}
                  </span>
                  <div className="agent-tx-main">
                    <div className="agent-tx-top">
                      <span className="agent-tx-symbol">
                        <span className="agent-card-strong">
                          {t.symbol ?? shortAddress(t.tokenId)}
                        </span>
                        {peer && (
                          <span className="agent-card-muted">
                            {' '}
                            {t.direction === 'in' ? '←' : '→'}{' '}
                            <span className="agent-mono">{peer}</span>
                          </span>
                        )}
                      </span>
                    </div>
                    {(showChainInSub || displayHash || timeLabel) && (
                      <div className="agent-tx-sub">
                        {showChainInSub && <span>{formatChainName(t.chain)}</span>}
                        {showChainInSub && (displayHash || timeLabel) && (
                          <span aria-hidden="true"> · </span>
                        )}
                        {displayHash &&
                          (txUrl ? (
                            <a
                              href={txUrl}
                              target="_blank"
                              rel="noopener noreferrer nofollow"
                              className="agent-tx-link agent-mono"
                              title={normalizedHash}
                            >
                              {displayHash} ↗
                            </a>
                          ) : (
                            <span className="agent-mono">{displayHash}</span>
                          ))}
                        {displayHash && timeLabel && <span aria-hidden="true"> · </span>}
                        {timeLabel && <span title={fullUtcTitle}>{timeLabel}</span>}
                      </div>
                    )}
                  </div>
                  <div className="agent-tx-amounts">
                    <TransferAmount amount={t.amount} numericAmount={t.numericAmount} />
                    {typeof t.valueUsd === 'number' && t.valueUsd > 0 ? (
                      <span className="agent-tx-usd">~{formatCompactMoney(t.valueUsd)}</span>
                    ) : t.unpriced ? (
                      <UnpricedDash />
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
        </div>
        {showFooter && (
          <div className="agent-card-summary">
            <span className="agent-card-muted">
              {filteredNoise > 0
                ? `Filtered ${filteredNoise} unverified / dust ${filteredNoise === 1 ? 'transfer' : 'transfers'}`
                : `${total} transfers`}
            </span>
            {total > 6 && (
              <button
                type="button"
                className="agent-card-action-link"
                aria-expanded={expanded}
                onClick={() => setExpanded((prev) => !prev)}
              >
                {expanded ? 'Show fewer' : `Show all ${total}`}
              </button>
            )}
          </div>
        )}
      </BlockFrame>
    );
  };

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
    const [scrub, setScrub] = useState<SparklineScrubState | null>(null);
    const p = card.payload ?? {};
    const symbol = p.symbol ?? 'TOKEN';
    const priceUsd = typeof p.priceUsd === 'number' ? p.priceUsd : null;
    const deltaPct = typeof p.change24hPct === 'number' ? p.change24hPct : null;
    const deltaUsd = typeof p.change24hUsd === 'number' ? p.change24hUsd : null;
    const sourceLabel = p.chainName
      ? formatChainName(p.chainName) === p.chainName.trim().toUpperCase()
        ? p.chainName
        : formatChainName(p.chainName)
      : p.chain
        ? formatChainName(p.chain)
        : 'Market';
    const stampTitle = formatIsoStamp(p.updatedAt);

    const sparkPoints: SparklinePoint[] = (p.history7d?.points ?? [])
      .map((pt) => {
        if (typeof pt === 'number') return Number.isFinite(pt) ? { value: pt } : null;
        const val = typeof pt.close === 'number' ? pt.close : pt.value;
        if (typeof val !== 'number' || !Number.isFinite(val)) return null;
        return { value: val, time: pt.time ?? pt.t ?? null };
      })
      .filter((pt): pt is SparklinePoint => pt !== null);

    const hasSpark = sparkPoints.length >= 2;

    const thirdStat = p.walletHolding
      ? {
          label: 'Wallet holds',
          title: formatCompactHoldingText(p.walletHolding.amount, symbol),
          node: <CompactHoldingAmount amount={p.walletHolding.amount} symbol={symbol} />,
        }
      : p.history7d
        ? {
            label: '7d range',
            title: `${formatPrice(p.history7d.lowUsd)}–${formatPrice(p.history7d.highUsd)}`,
            node: (
              <>
                <Price value={p.history7d.lowUsd} />–<Price value={p.history7d.highUsd} />
              </>
            ),
          }
        : p.exchanges?.length
          ? {
              label: 'Exchanges',
              title: p.exchanges.slice(0, 3).join(', '),
              node: p.exchanges.slice(0, 3).join(', '),
            }
          : null;

    return (
      <BlockFrame
        density="card"
        className="agent-price-card"
        cardType="token-price"
        titleNode={
          <span className="agent-price-id">
            <AssetBadge logoUrl={p.logoUrl} label={symbol} size={20} />
            <span className="agent-card-strong">{symbol}</span>
            <span className="agent-card-muted">· {sourceLabel}</span>
          </span>
        }
        meta={hasSpark ? '7D · Live' : 'Live'}
        metaTitle={stampTitle}
      >
        <div className="agent-card-hero">
          <span className="agent-card-hero-main">
            <span className="agent-card-hero-val">
              {scrub ? (
                <Price value={scrub.value} />
              ) : priceUsd !== null ? (
                <Price value={priceUsd} />
              ) : (
                '—'
              )}
            </span>
            {scrub?.label && (
              <span className="agent-spark-scrub-tag" data-testid="spark-scrub-tag">
                {scrub.label}
              </span>
            )}
          </span>
        </div>
        {hasSpark && (
          <EditorialSparkline
            points={sparkPoints}
            highValue={p.history7d?.highUsd}
            lowValue={p.history7d?.lowUsd}
            formatAxisValue={(v) => <Price value={v} />}
            formatAxisLabel={formatSparkDayUtc}
            formatScrubLabel={formatSparkDayUtc}
            onScrubChange={setScrub}
          />
        )}
        {((p.price24hAgoUsd !== null && p.price24hAgoUsd !== undefined) ||
          deltaUsd !== null ||
          deltaPct !== null ||
          thirdStat) && (
          <BlockSummaryStrip>
            <BlockSummaryStat
              label="24h ago"
              value={typeof p.price24hAgoUsd === 'number' ? <Price value={p.price24hAgoUsd} /> : '—'}
            />
            <BlockSummaryStat
              label="24h change"
              value={
                deltaUsd !== null ? (
                  <>
                    {deltaUsd >= 0 ? '+' : '−'}
                    <Price value={Math.abs(deltaUsd)} />
                    {deltaPct !== null && (
                      <span className="agent-stat-pct">({formatSignedPct(deltaPct)})</span>
                    )}
                  </>
                ) : deltaPct !== null ? (
                  formatSignedPct(deltaPct)
                ) : (
                  '—'
                )
              }
            />
            {thirdStat && (
              <BlockSummaryStat
                label={thirdStat.label}
                value={thirdStat.node}
                title={thirdStat.title}
              />
            )}
          </BlockSummaryStrip>
        )}
      </BlockFrame>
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
