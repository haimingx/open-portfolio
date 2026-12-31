'use client';

import Link from 'next/link';
import { useState } from 'react';
import {
  createCardRegistry,
  type AgentCardPart,
  type CardRegistry,
} from '@/lib/agent-core/client';
import {
  formatAmount,
  formatCompactMoney,
  formatDay,
  formatMoney,
  formatPrice,
  formatStamp,
  shortAddress,
  smallAmountParts,
} from '@/lib/format';
import { parseUtcDateMs } from '@/lib/portfolio-agent/context';
import { Price } from '@/components/price';
import { explorerTxUrl } from './explorer';
import {
  EditorialSparkline,
  formatSparkDateTimeUtc,
  formatSparkDayUtc,
  type SparklinePoint,
  type SparklineScrubState,
} from './sparkline';

export interface CardInteractionCallbacks {
  currentWalletAddress?: string | null;
  onFocusItem?: (kind: 'token' | 'position', key: string) => void;
  onFilterChain?: (chain: string | null) => void;
  onNavigateWallet?: (wallet: string) => void;
  onNavigateCompare?: (first: string, second: string) => void;
}

const WALLET_SEGMENT_RE =
  /^(0x[a-fA-F0-9]{40}|[a-zA-Z0-9-]{1,63}(\.[a-zA-Z0-9-]{1,63})*\.eth)$/;

function safeWalletSegment(value?: string | null): string | null {
  const trimmed = value?.trim();
  return trimmed && WALLET_SEGMENT_RE.test(trimmed) ? trimmed : null;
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

// Monotonic botanical strata ramp matching host --l6..--l1 smoothly in both Light & Dark themes.
const STRATA_STEPS = [6, 5, 4, 3, 2, 1] as const;

const CARD_CHAIN_NAMES: Record<string, string> = {
  eth: 'Ethereum',
  base: 'Base',
  arb: 'Arbitrum',
  op: 'OP',
  bsc: 'BNB Chain',
  matic: 'Polygon',
  avax: 'Avalanche',
  ftm: 'Fantom',
  xdai: 'Gnosis',
  mnt: 'Mantle',
  linea: 'Linea',
  era: 'zkSync Era',
  scrl: 'Scroll',
  blast: 'Blast',
  zora: 'Zora',
  hyper: 'HyperEVM',
  hyperevm: 'HyperEVM',
  plasma: 'Plasma',
  uni: 'Unichain',
  sonic: 'Sonic',
  bera: 'Berachain',
  celo: 'Celo',
  cro: 'Cronos',
  metis: 'Metis',
  mode: 'Mode',
  sei: 'Sei',
  taiko: 'Taiko',
};

function formatCardChainName(raw?: string | null): string {
  if (!raw) return '';
  const lower = raw.trim().toLowerCase();
  return CARD_CHAIN_NAMES[lower] ?? raw.trim().toUpperCase();
}

function formatSignedPct(pct: number, suffix = ''): string {
  const sign = pct >= 0 ? '+' : '−';
  return `${sign}${Math.abs(pct).toFixed(2)}%${suffix}`;
}

function formatSignedCompactUsd(usd: number): string {
  const sign = usd >= 0 ? '+' : '−';
  return `${sign}${formatCompactMoney(Math.abs(usd))}`;
}

function formatIsoStamp(iso?: string | null): string | undefined {
  if (!iso) return undefined;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return undefined;
  return formatStamp(ts);
}

function formatIsoDay(iso?: string | null): string | undefined {
  const ts = parseUtcDateMs(iso);
  return ts === null ? undefined : formatDay(ts);
}

function formatShortTimestamp(iso?: string | null): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${mo}-${day} ${hh}:${mm}`;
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

function HoldingAmount({ amount }: { amount?: number }) {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    return <span className="agent-card-muted">—</span>;
  }
  const tiny = smallAmountParts(amount);
  if (tiny) {
    return (
      <span title={tiny.full}>
        <span aria-hidden="true">
          {tiny.lead}
          <sub className="zeros">{tiny.zeros}</sub>
          {tiny.tail}
        </span>
        <span className="sr-status">{tiny.full}</span>
      </span>
    );
  }
  return <>{formatAmount(amount)}</>;
}

function formatCompactHoldingText(amount: number, symbol: string): string {
  if (!Number.isFinite(amount) || amount === 0) return `0 ${symbol}`;
  const tiny = smallAmountParts(amount);
  if (tiny) return `${tiny.full} ${symbol}`;
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '−' : '';
  if (abs >= 1_000_000) return `${(amount / 1_000_000).toFixed(2)}M ${symbol}`;
  if (abs >= 1_000) return `${amount.toLocaleString('en-US', { maximumFractionDigits: 1 })} ${symbol}`;
  if (abs >= 1) return `${amount.toLocaleString('en-US', { maximumFractionDigits: 3 })} ${symbol}`;
  return `${sign}${abs.toFixed(6).replace(/\.?0+$/, '')} ${symbol}`;
}

function CompactHoldingAmount({ amount, symbol }: { amount: number; symbol: string }) {
  const tiny = smallAmountParts(amount);
  if (tiny) {
    return (
      <span title={`${tiny.full} ${symbol}`}>
        <span aria-hidden="true">
          {tiny.lead}
          <sub className="zeros">{tiny.zeros}</sub>
          {tiny.tail}
        </span>
        <span className="sr-status">{tiny.full}</span> {symbol}
      </span>
    );
  }
  return <>{formatCompactHoldingText(amount, symbol)}</>;
}

function UnpricedDash() {
  return (
    <span className="agent-card-unpriced" title="No price" aria-label="Unpriced">
      —
    </span>
  );
}

function CardLogoBadge({
  logoUrl,
  label,
  size = 18,
}: {
  logoUrl?: string | null;
  label: string;
  size?: number;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = Boolean(logoUrl) && failedUrl !== logoUrl;

  if (showImage && logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- small ringed asset/protocol icon
      <img
        src={logoUrl}
        alt=""
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className="agent-card-logo"
        onError={() => setFailedUrl(logoUrl)}
      />
    );
  }

  return (
    <span
      className="agent-card-monogram"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {label.slice(0, 2).toUpperCase()}
    </span>
  );
}

const CLIENT_IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const CLIENT_INTERNAL_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa'];

function safeExternalHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username !== '' || parsed.password !== '') return null;
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (!host || !host.includes('.')) return null;
    if (host.includes(':') || host.includes('[') || host.includes(']')) return null;
    if (CLIENT_IPV4_RE.test(host)) return null;
    if (host === 'localhost' || CLIENT_INTERNAL_SUFFIXES.some((s) => host.endsWith(s))) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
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
      <div className="agent-card" data-card-type="wallet-summary">
        <div className="agent-card-head">
          <span className="agent-card-head-title">{card.title ?? p.label ?? 'Wallet Summary'}</span>
          <span className="agent-card-head-meta" title={stampTitle}>
            {chainCount} {chainCount === 1 ? 'chain' : 'chains'}
          </span>
        </div>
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
          <div className="agent-card-chain-block">
            <div className="agent-strata-bar" role="group" aria-label="Chain allocation">
              {chains.map((c, idx) => {
                const step = STRATA_STEPS[Math.min(idx, STRATA_STEPS.length - 1)];
                const segStyle = {
                  flex: `${Math.max(1, c.sharePct)} 0 0`,
                  background: `var(--l${step})`,
                };
                if (callbacks.onFilterChain) {
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className="agent-strata-seg"
                      style={segStyle}
                      title={`${c.name} · ${c.sharePct.toFixed(1)}%`}
                      aria-label={`Filter by ${c.name} (${c.sharePct.toFixed(1)}%)`}
                      onClick={() => callbacks.onFilterChain?.(c.id)}
                    />
                  );
                }
                return (
                  <span
                    key={c.id}
                    className="agent-strata-seg"
                    style={segStyle}
                    title={`${c.name} · ${c.sharePct.toFixed(1)}%`}
                  />
                );
              })}
            </div>
            <div className="agent-chain-legend">
              {chains.slice(0, 4).map((c, idx) => {
                const step = STRATA_STEPS[Math.min(idx, STRATA_STEPS.length - 1)];
                const label = c.name || formatCardChainName(c.id);
                if (callbacks.onFilterChain) {
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className="agent-strata-legend-btn"
                      onClick={() => callbacks.onFilterChain?.(c.id)}
                    >
                      <span
                        className="agent-strata-swatch"
                        style={{ background: `var(--l${step})` }}
                        aria-hidden="true"
                      />
                      <span>{label}</span>
                      <span className="agent-card-muted">{c.sharePct.toFixed(1)}%</span>
                    </button>
                  );
                }
                return (
                  <span key={c.id} className="agent-strata-legend-item">
                    <span
                      className="agent-strata-swatch"
                      style={{ background: `var(--l${step})` }}
                      aria-hidden="true"
                    />
                    <span>{label}</span>
                    <span className="agent-card-muted">{c.sharePct.toFixed(1)}%</span>
                  </span>
                );
              })}
            </div>
          </div>
        )}
        <div className="agent-card-summary">
          <div className="agent-card-summary-items">
            <div className="agent-card-stat">
              <span className="agent-card-stat-label">Chains</span>
              <span className="agent-card-stat-val">{chainCount}</span>
            </div>
            {p.story && (
              <div className="agent-card-stat">
                <span className="agent-card-stat-label">On-chain age</span>
                <span className="agent-card-stat-val">
                  {p.story.age} ({p.story.firstActiveYear})
                </span>
              </div>
            )}
          </div>
          {walletHref && (
            <a
              href={walletHref}
              target="_blank"
              rel="noopener noreferrer"
              className="agent-card-action-link"
            >
              Open wallet ↗
            </a>
          )}
        </div>
      </div>
    );
  };

  const HoldingsListCard = ({ card }: { card: AgentCardPart<HoldingsPayload> }) => {
    const p = card.payload ?? {};
    const tokens = p.tokens ?? [];
    const positions = p.positions ?? [];
    const visibleTokens = tokens.slice(0, 6);
    const visiblePositions = positions.slice(0, 5);
    const visibleCount = visibleTokens.length + visiblePositions.length;
    const totalMatched = Math.max(p.totalMatchedCount ?? 0, tokens.length + positions.length);
    const isTruncated = totalMatched > visibleCount;
    const isRowUnpriced = (t: NonNullable<HoldingsPayload['tokens']>[number]) =>
      Boolean(t.unpriced) || (p.filter === 'unpriced' && t.valueUsd === 0);
    const allUnpriced =
      p.filter === 'unpriced' ||
      (visibleTokens.length > 0 && visiblePositions.length === 0 && visibleTokens.every(isRowUnpriced));

    const computedSubtotal =
      visibleTokens.reduce((sum, t) => sum + (isRowUnpriced(t) ? 0 : t.valueUsd), 0) +
      visiblePositions.reduce((sum, pos) => sum + pos.netUsd, 0);
    const subtotalUsd =
      typeof p.shownTotalUsd === 'number' && visibleCount === tokens.length + positions.length
        ? p.shownTotalUsd
        : computedSubtotal;
    const chainDisplayName = p.chainFilter ? formatCardChainName(p.chainFilter) : '';

    let headerMeta: string;
    if (allUnpriced) {
      headerMeta = isTruncated ? `Top ${visibleCount} of ${totalMatched} · No price` : 'No price';
    } else {
      const subtotalText = formatCompactMoney(subtotalUsd);
      if (isTruncated) {
        headerMeta = `Top ${visibleCount} of ${totalMatched} · ${subtotalText}`;
      } else if (chainDisplayName) {
        headerMeta = `${chainDisplayName} · ${subtotalText}`;
      } else {
        headerMeta = subtotalText;
      }
    }

    return (
      <div className="agent-card" data-card-type="holdings-list">
        <div className="agent-card-head">
          <span className="agent-card-head-title">{card.title ?? 'Holdings'}</span>
          <span className="agent-card-head-meta">{headerMeta}</span>
        </div>
        <div className="agent-card-body">
          {visibleTokens.length > 0 && (
            <div className="agent-holdings-cols agent-holdings-head" aria-hidden="true">
              <span>Token</span>
              <span className="agent-holdings-col-amt">Amount</span>
              <span className="agent-holdings-col-share">Share</span>
              <span className="agent-holdings-col-val">Value</span>
            </div>
          )}
          {visibleTokens.map((t) => {
            const unpriced = isRowUnpriced(t);
            const chainNames = t.chains?.slice(0, 3).map((ch) => formatCardChainName(ch)) ?? [];
            const shareText =
              !unpriced && typeof t.sharePct === 'number' && t.sharePct > 0
                ? `${t.sharePct.toFixed(1)}%`
                : '—';
            return (
              <button
                key={t.key}
                type="button"
                className="agent-card-row-btn agent-holdings-cols"
                onClick={() => callbacks.onFocusItem?.('token', t.key)}
              >
                <span className="agent-card-entity">
                  <CardLogoBadge logoUrl={t.logoUrl} label={t.symbol} size={20} />
                  <span className="agent-card-entity-text">
                    <span className="agent-card-strong">{t.symbol}</span>
                    {!unpriced && typeof t.sharePct === 'number' && t.sharePct > 0 && (
                      <span className="agent-card-muted agent-holdings-inline-share">
                        {' '}
                        {t.sharePct.toFixed(1)}%
                      </span>
                    )}
                    {chainNames.length > 0 ? (
                      <span className="agent-card-muted"> · {chainNames.join(', ')}</span>
                    ) : null}
                  </span>
                </span>
                <span className="agent-holdings-col-amt agent-card-num agent-card-muted">
                  <HoldingAmount amount={t.amount} />
                </span>
                <span className="agent-holdings-col-share agent-card-num agent-card-muted">
                  {shareText}
                </span>
                <span className="agent-holdings-col-val agent-card-num">
                  {unpriced ? <UnpricedDash /> : formatMoney(t.valueUsd)}
                </span>
              </button>
            );
          })}
          {visiblePositions.map((pos) => (
            <button
              key={pos.key}
              type="button"
              className="agent-card-row-btn"
              onClick={() => callbacks.onFocusItem?.('position', pos.key)}
            >
              <span className="agent-card-entity">
                <CardLogoBadge logoUrl={pos.protocolLogoUrl} label={pos.protocol} size={20} />
                <span className="agent-card-entity-text">
                  <span className="agent-card-strong">{pos.protocol}</span>
                  <span className="agent-card-muted"> · {formatCardChainName(pos.chain)}</span>
                </span>
              </span>
              <span className="agent-card-right">
                <span className="agent-card-num">{formatMoney(pos.netUsd)}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  };

  const RiskAlertCard = ({ card }: { card: AgentCardPart<RiskAlertPayload> }) => {
    const p = card.payload ?? {};
    const debtRows = p.debtPositions ?? [];
    const unpricedTotal = (p.unpricedCount ?? 0) + (p.zeroPriceCount ?? 0);

    const statusNode = p.criticalCount ? (
      <span className="agent-card-head-meta agent-health-critical">
        {p.criticalCount} critical
      </span>
    ) : p.lowHealthCount ? (
      <span className="agent-card-head-meta agent-health-low">
        {p.lowHealthCount} low health
      </span>
    ) : debtRows.length > 0 ? (
      <span className="agent-card-head-meta">
        {debtRows.length} borrowed
      </span>
    ) : (
      <span className="agent-card-head-meta">No DeFi debt</span>
    );

    return (
      <div className="agent-card" data-card-type="risk-alert">
        <div className="agent-card-head">
          <span className="agent-card-head-title">{card.title ?? 'Risk Diagnosis'}</span>
          {statusNode}
        </div>
        {debtRows.length > 0 && (
          <div className="agent-card-body">
            {debtRows.slice(0, 4).map((pos) => {
              const suppliedUsd = pos.supplied?.reduce((s, a) => s + a.valueUsd, 0) ?? 0;
              const healthClass =
                pos.severity === 'critical'
                  ? 'agent-health-critical'
                  : pos.severity === 'low'
                    ? 'agent-health-low'
                    : 'agent-card-muted';
              return (
                <button
                  key={pos.key}
                  type="button"
                  className="agent-card-row-btn agent-risk-row"
                  onClick={() => callbacks.onFocusItem?.('position', pos.key)}
                >
                  <span className="agent-risk-main">
                    <span className="agent-risk-title">
                      <span className="agent-card-strong">{pos.protocol}</span>
                      <span className="agent-card-muted"> · {formatCardChainName(pos.chain)}</span>
                    </span>
                    <span className="agent-risk-sub">
                      {suppliedUsd > 0 && <>Supplied {formatCompactMoney(suppliedUsd)} · </>}
                      Borrowed {formatCompactMoney(pos.debtUsd)}
                      {pos.health !== null && (
                        <>
                          {' '}
                          ·{' '}
                          <span className={healthClass}>
                            Health factor {pos.health.toFixed(2)}
                            {typeof pos.liquidationBufferPct === 'number'
                              ? ` (−${pos.liquidationBufferPct}% buffer)`
                              : ''}
                          </span>
                        </>
                      )}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
        <div className="agent-card-summary">
          <div className="agent-card-summary-items">
            {p.largestHolding && (
              <div className="agent-card-stat">
                <span className="agent-card-stat-label">Top holding</span>
                <span className="agent-card-stat-val">
                  {p.largestHolding.name} ({p.largestHolding.sharePct}%)
                </span>
              </div>
            )}
            {p.largestChain && (
              <div className="agent-card-stat">
                <span className="agent-card-stat-label">Top chain</span>
                <span className="agent-card-stat-val">
                  {p.largestChain.name} ({p.largestChain.sharePct}%)
                </span>
              </div>
            )}
            <div className="agent-card-stat">
              <span className="agent-card-stat-label">Total debt</span>
              <span className="agent-card-stat-val">
                {typeof p.totalDebtUsd === 'number' ? formatMoney(p.totalDebtUsd) : '$0'}
              </span>
            </div>
            {unpricedTotal > 0 && (
              <div className="agent-card-stat">
                <span className="agent-card-stat-label">Unpriced</span>
                <span className="agent-card-stat-val">{unpricedTotal}</span>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  const ValueTrendCard = ({ card }: { card: AgentCardPart<ValueTrendPayload> }) => {
    const [scrub, setScrub] = useState<SparklineScrubState | null>(null);
    const p = card.payload ?? {};
    const sparkPoints: SparklinePoint[] = (p.points ?? [])
      .map((pt) => {
        if (typeof pt === 'number') return Number.isFinite(pt) ? { value: pt } : null;
        if (typeof pt.value !== 'number' || !Number.isFinite(pt.value)) return null;
        return { value: pt.value, time: pt.time ?? pt.t ?? null };
      })
      .filter((pt): pt is SparklinePoint => pt !== null);
    const hasRange =
      typeof p.low?.valueUsd === 'number' && typeof p.high?.valueUsd === 'number';
    const heroVal = scrub
      ? formatMoney(scrub.value)
      : typeof p.endUsd === 'number'
        ? formatMoney(p.endUsd)
        : '—';

    const windowStart = formatIsoStamp(p.startTime ?? sparkPoints[0]?.time);
    const windowEnd = formatIsoStamp(p.endTime ?? sparkPoints[sparkPoints.length - 1]?.time);
    const windowTooltip =
      windowStart && windowEnd ? `${windowStart} – ${windowEnd}` : windowEnd ?? undefined;

    return (
      <div className="agent-card" data-card-type="value-trend">
        <div className="agent-card-head">
          <span className="agent-card-head-title">{card.title ?? '7-Day Trend'}</span>
          <span className="agent-card-head-meta" title={windowTooltip}>
            7D
          </span>
        </div>
        <div className="agent-card-hero">
          <span className="agent-card-hero-main">
            <span className="agent-card-hero-val">{heroVal}</span>
            {scrub?.label && (
              <span className="agent-spark-scrub-tag" data-testid="spark-scrub-tag">
                {scrub.label}
              </span>
            )}
          </span>
        </div>
        {sparkPoints.length >= 2 && (
          <EditorialSparkline
            points={sparkPoints}
            highValue={p.high?.valueUsd}
            lowValue={p.low?.valueUsd}
            formatAxisValue={(v) => formatCompactMoney(v)}
            formatAxisLabel={formatSparkDayUtc}
            formatScrubLabel={formatSparkDateTimeUtc}
            onScrubChange={setScrub}
          />
        )}
        <div className="agent-card-summary">
          <div className="agent-card-summary-items">
            <div className="agent-card-stat">
              <span className="agent-card-stat-label">7d start</span>
              <span className="agent-card-stat-val">
                {typeof p.startUsd === 'number' ? formatCompactMoney(p.startUsd) : '—'}
              </span>
            </div>
            <div className="agent-card-stat">
              <span className="agent-card-stat-label">7d change</span>
              <span className="agent-card-stat-val">
                {typeof p.deltaUsd === 'number' ? (
                  <>
                    {formatSignedCompactUsd(p.deltaUsd)}
                    {typeof p.deltaPct === 'number' && (
                      <span className="agent-stat-pct">({formatSignedPct(p.deltaPct)})</span>
                    )}
                  </>
                ) : typeof p.deltaPct === 'number' ? (
                  formatSignedPct(p.deltaPct)
                ) : (
                  '—'
                )}
              </span>
            </div>
            {hasRange && (
              <div className="agent-card-stat">
                <span className="agent-card-stat-label">7d range</span>
                <span className="agent-card-stat-val">
                  {formatCompactMoney(p.low!.valueUsd)}–{formatCompactMoney(p.high!.valueUsd)}
                </span>
              </div>
            )}
            <div className="agent-card-stat">
              <span className="agent-card-stat-label">Max drawdown</span>
              <span className="agent-card-stat-val">
                {typeof p.maxDrawdownPct === 'number' ? `−${p.maxDrawdownPct.toFixed(2)}%` : '—'}
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  };

  const WalletCompareCard = ({ card }: { card: AgentCardPart<WalletComparePayload> }) => {
    const a = card.payload?.first;
    const b = card.payload?.second;
    const shared = card.payload?.sharedChains ?? [];
    const sharedTokens = card.payload?.sharedTokens ?? [];
    const aLeads = (a?.totalUsd ?? 0) >= (b?.totalUsd ?? 0);
    const firstSeg = safeWalletSegment(a?.path) ?? safeWalletSegment(a?.address);
    const secondSeg = safeWalletSegment(b?.path) ?? safeWalletSegment(b?.address);
    const compareHref =
      firstSeg && secondSeg
        ? `/${encodeURIComponent(firstSeg)}/vs/${encodeURIComponent(secondSeg)}`
        : null;

    const renderCompareSide = (
      side: NonNullable<WalletComparePayload['first']>,
      isAhead: boolean,
    ) => {
      const displayName = side.label ?? (side.address ? shortAddress(side.address) : 'Wallet');
      return (
        <div className="agent-card-row agent-compare-row">
          <span className="agent-compare-id">
            <span className={isAhead ? 'agent-ens-tag' : 'agent-ens-tag behind'}>
              {displayName}
            </span>
            <span className="agent-card-muted agent-compare-meta">
              {side.chainCount ?? 0} {(side.chainCount ?? 0) === 1 ? 'chain' : 'chains'}
              {side.age ? ` · ${side.age}` : ''}
              {(side.criticalCount ?? 0) > 0 && (
                <>
                  {' '}
                  ·{' '}
                  <span className="agent-health-critical">
                    {side.criticalCount} critical
                  </span>
                </>
              )}
            </span>
          </span>
          <span className={isAhead ? 'agent-compare-val ahead' : 'agent-compare-val behind'}>
            {typeof side.totalUsd === 'number' ? formatCompactMoney(side.totalUsd) : '—'}
          </span>
        </div>
      );
    };

    return (
      <div className="agent-card" data-card-type="wallet-compare">
        <div className="agent-card-head">
          <span className="agent-card-head-title">{card.title ?? 'Wallet Comparison'}</span>
          <span className="agent-card-head-meta">
            {shared.length} shared {shared.length === 1 ? 'chain' : 'chains'}
          </span>
        </div>
        <div className="agent-card-body">
          {a && renderCompareSide(a, aLeads)}
          {b && renderCompareSide(b, !aLeads)}
        </div>
        <div className="agent-card-summary">
          <div className="agent-card-summary-items">
            {sharedTokens.length > 0 && (
              <div className="agent-card-stat">
                <span className="agent-card-stat-label">Shared tokens</span>
                <span className="agent-card-stat-val">
                  {sharedTokens
                    .slice(0, 4)
                    .map((t) => t.symbol)
                    .join(', ')}
                </span>
              </div>
            )}
            {((a?.debtUsd ?? 0) > 0 || (b?.debtUsd ?? 0) > 0) && (
              <div className="agent-card-stat">
                <span className="agent-card-stat-label">DeFi debt</span>
                <span className="agent-card-stat-val">
                  {formatCompactMoney(a?.debtUsd ?? 0)} vs {formatCompactMoney(b?.debtUsd ?? 0)}
                </span>
              </div>
            )}
          </div>
          {compareHref && (
            <a
              href={compareHref}
              target="_blank"
              rel="noopener noreferrer"
              className="agent-card-action-link"
            >
              Open full comparison ↗
            </a>
          )}
        </div>
      </div>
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
      <div className="agent-card" data-card-type="coverage-check">
        <div className="agent-card-head">
          <span className="agent-card-head-title">{card.title ?? 'Coverage Check'}</span>
          <span className="agent-card-head-meta">
            {total > 0 ? `Counted · ${total} ${total === 1 ? 'match' : 'matches'}` : 'Not counted'}
          </span>
        </div>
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
          <Link href={coverageHref} className="agent-card-action-link">
            Browse full coverage →
          </Link>
        </div>
      </div>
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
          ? formatCardChainName(rawChains[0])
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
      <div className="agent-card" data-card-type="transfer-list">
        <div className="agent-card-head">
          <span className="agent-card-head-title">Recent Transfers</span>
          <span className="agent-card-head-meta">{metaLabel}</span>
        </div>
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
              const timeLabel = formatShortTimestamp(t.timestamp);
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
                        {showChainInSub && <span>{formatCardChainName(t.chain)}</span>}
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
                        {timeLabel && <span>{timeLabel}</span>}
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
      </div>
    );
  };

  const TrendingWalletsCard = ({ card }: { card: AgentCardPart<TrendingWalletsPayload> }) => {
    const wallets = card.payload?.wallets ?? [];
    return (
      <div className="agent-card" data-card-type="trending-wallets">
        <div className="agent-card-head">
          <span className="agent-card-head-title">{card.title ?? 'Trending Wallets'}</span>
          <span className="agent-card-head-meta">
            {wallets.length} {wallets.length === 1 ? 'wallet' : 'wallets'}
          </span>
        </div>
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
      </div>
    );
  };

  const TokenPriceCard = ({ card }: { card: AgentCardPart<TokenPriceCardPayload> }) => {
    const [scrub, setScrub] = useState<SparklineScrubState | null>(null);
    const p = card.payload ?? {};
    const symbol = p.symbol ?? 'TOKEN';
    const priceUsd = typeof p.priceUsd === 'number' ? p.priceUsd : null;
    const deltaPct = typeof p.change24hPct === 'number' ? p.change24hPct : null;
    const deltaUsd = typeof p.change24hUsd === 'number' ? p.change24hUsd : null;
    const sourceLabel = p.chainName ? p.chainName : 'Market';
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
      <div className="agent-card agent-price-card" data-card-type="token-price">
        <div className="agent-card-head">
          <span className="agent-price-id">
            <CardLogoBadge logoUrl={p.logoUrl} label={symbol} size={20} />
            <span className="agent-card-strong">{symbol}</span>
            <span className="agent-card-muted">· {sourceLabel}</span>
          </span>
          <span className="agent-card-head-meta" title={stampTitle}>
            {hasSpark ? '7D · Live' : 'Live'}
          </span>
        </div>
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
          <div className="agent-card-summary">
            <div className="agent-card-summary-items">
              <div className="agent-card-stat">
                <span className="agent-card-stat-label">24h ago</span>
                <span className="agent-card-stat-val">
                  {typeof p.price24hAgoUsd === 'number' ? <Price value={p.price24hAgoUsd} /> : '—'}
                </span>
              </div>
              <div className="agent-card-stat">
                <span className="agent-card-stat-label">24h change</span>
                <span className="agent-card-stat-val">
                  {deltaUsd !== null ? (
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
                  )}
                </span>
              </div>
              {thirdStat && (
                <div className="agent-card-stat">
                  <span className="agent-card-stat-label">{thirdStat.label}</span>
                  <span className="agent-card-stat-val" title={thirdStat.title}>
                    {thirdStat.node}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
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
      <div className="agent-card" data-card-type="web-sources">
        <div className="agent-card-head">
          <span className="agent-card-head-title">{card.title ?? 'Web Sources'}</span>
          <span className="agent-card-head-meta">
            {safeResults.length} {safeResults.length === 1 ? 'result' : 'results'}
          </span>
        </div>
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
      </div>
    );
  };

  return createCardRegistry({
    'wallet-summary': WalletSummaryCard,
    'holdings-list': HoldingsListCard,
    'token-price': TokenPriceCard,
    'risk-alert': RiskAlertCard,
    'value-trend': ValueTrendCard,
    'wallet-compare': WalletCompareCard,
    'coverage-check': CoverageCheckCard,
    'transfer-list': TransferListCard,
    'trending-wallets': TrendingWalletsCard,
    'web-sources': WebSourcesCard,
  });
}
