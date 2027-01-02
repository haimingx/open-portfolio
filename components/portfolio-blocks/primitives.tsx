'use client';

import type { ReactNode } from 'react';
import { TokenLogo } from '@/components/logo';
import { parseUtcDateMs } from '@/lib/date';
import {
  formatAmount,
  formatCompactMoney,
  formatDay,
  formatStamp,
  smallAmountParts,
} from '@/lib/format';
import { WALLET_SEGMENT_RE } from '@/lib/sanitize';
import type { TrendDirection } from './trend';

export type BlockDensity = 'card' | 'page';

// Monotonic botanical strata ramp matching host --l6..--l1 smoothly in both Light & Dark themes.
export const STRATA_STEPS = [6, 5, 4, 3, 2, 1] as const;

export const BLOCK_CHAIN_NAMES: Record<string, string> = {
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

export function safeWalletSegment(value?: string | null): string | null {
  const trimmed = value?.trim();
  return trimmed && WALLET_SEGMENT_RE.test(trimmed) ? trimmed : null;
}

export function formatChainName(raw?: string | null): string {
  if (!raw) return '';
  const lower = raw.trim().toLowerCase();
  return BLOCK_CHAIN_NAMES[lower] ?? raw.trim().toUpperCase();
}

/**
 * Returns true when a chart block title already mentions the timeframe window
 * (e.g. "7-Day Combined Value" or "ETH 7D") so the top-right window badge can
 * be suppressed without duplicating "7D" twice on the same header.
 */
export function titleMentionsWindow(
  title?: string | null,
  windowLabel = '7D',
): boolean {
  if (!title) return false;
  const cleanTitle = title.trim().toLowerCase();
  const cleanWin = windowLabel.trim().toLowerCase();
  if (!cleanTitle || !cleanWin) return false;

  const dayMatch = /^(\d+)\s*d(?:ay)?s?$/.exec(cleanWin);
  if (dayMatch) {
    const n = dayMatch[1];
    const re = new RegExp(`\\b${n}\\s*-?\\s*(?:d|day|days)\\b`, 'i');
    if (re.test(cleanTitle)) return true;
    if (n === '7' && /\bseven\s*-?\s*days?\b/i.test(cleanTitle)) return true;
    if (n === '30' && /\bthirty\s*-?\s*days?\b/i.test(cleanTitle)) return true;
  }

  return cleanTitle.includes(cleanWin);
}

export function formatSignedPct(pct: number, suffix = ''): string {
  const sign = pct >= 0 ? '+' : '−';
  return `${sign}${Math.abs(pct).toFixed(2)}%${suffix}`;
}

export function formatSignedCompactUsd(usd: number): string {
  const sign = usd >= 0 ? '+' : '−';
  return `${sign}${formatCompactMoney(Math.abs(usd))}`;
}

export function formatIsoStamp(iso?: string | null): string | undefined {
  if (!iso) return undefined;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return undefined;
  return formatStamp(ts);
}

export function formatIsoDay(iso?: string | null): string | undefined {
  const ts = parseUtcDateMs(iso);
  return ts === null ? undefined : formatDay(ts);
}

export function HoldingAmount({ amount }: { amount?: number }) {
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

export function formatCompactHoldingText(amount: number, symbol: string): string {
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

export function CompactHoldingAmount({ amount, symbol }: { amount: number; symbol: string }) {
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

export function UnpricedDash() {
  return (
    <span className="agent-card-unpriced" title="No price" aria-label="Unpriced">
      —
    </span>
  );
}

export function AssetBadge({
  logoUrl,
  label,
  size = 20,
}: {
  logoUrl?: string | null;
  label: string;
  size?: number;
}) {
  return <TokenLogo src={logoUrl} symbol={label} size={size} />;
}

export interface BlockFrameProps {
  density?: BlockDensity;
  title?: ReactNode;
  titleNode?: ReactNode;
  subtotal?: ReactNode;
  meta?: ReactNode;
  metaTitle?: string;
  ariaLabel?: string;
  cardType?: string;
  blockType?: string;
  blockId?: string;
  className?: string;
  layout?: 'rail' | 'compact';
  studioControls?: ReactNode;
  children: ReactNode;
}

/**
 * Shared architectural frame: renders compact ledger cards at density="card" (Assistant chat)
 * and inherits the exact host `.block` + sticky `.rail` two-column editorial rhythm at density="page".
 */
export function BlockFrame({
  density = 'page',
  title,
  titleNode,
  subtotal,
  meta,
  metaTitle,
  ariaLabel,
  cardType,
  blockType,
  blockId,
  className,
  layout = 'rail',
  studioControls,
  children,
}: BlockFrameProps) {
  if (density === 'card') {
    const classes = className ? `agent-card ${className}` : 'agent-card';
    return (
      <div className={classes} data-card-type={cardType}>
        {(titleNode !== undefined || title !== undefined || meta !== undefined) && (
          <div className="agent-card-head">
            {titleNode !== undefined ? (
              titleNode
            ) : (
              <span className="agent-card-head-title">{title}</span>
            )}
            {meta !== undefined &&
              (typeof meta === 'string' || typeof meta === 'number' ? (
                <span className="agent-card-head-meta" title={metaTitle}>
                  {meta}
                </span>
              ) : (
                meta
              ))}
          </div>
        )}
        {children}
      </div>
    );
  }

  if (layout === 'compact') {
    const classes = className ? `pb-block pb-block-compact ${className}` : 'pb-block pb-block-compact';
    return (
      <section
        className={classes}
        data-block-type={blockType}
        data-block-id={blockId}
        data-studio-block={studioControls ? 'true' : undefined}
        aria-label={ariaLabel ?? (typeof title === 'string' ? title : undefined)}
      >
        <div className="pb-compact-head">
          <div className="pb-compact-head-main">
            {titleNode !== undefined ? titleNode : title ? <h2>{title}</h2> : null}
            {subtotal !== undefined && <span className="pb-compact-subtotal num">{subtotal}</span>}
            {meta !== undefined && (
              <span className="pb-compact-meta" title={metaTitle}>
                {meta}
              </span>
            )}
          </div>
          {studioControls}
        </div>
        <div className="pb-block-main">{children}</div>
      </section>
    );
  }

  const classes = className ? `block pb-block ${className}` : 'block pb-block';
  return (
    <section
      className={classes}
      data-block-type={blockType}
      data-block-id={blockId}
      data-studio-block={studioControls ? 'true' : undefined}
      aria-label={ariaLabel ?? (typeof title === 'string' ? title : undefined)}
    >
      <div className="rail">
        {titleNode !== undefined ? titleNode : title ? <h2>{title}</h2> : null}
        {subtotal !== undefined && <p className="subtotal num">{subtotal}</p>}
        {meta !== undefined && (
          <p className="of" title={metaTitle}>
            {meta}
          </p>
        )}
      </div>
      <div className="pb-block-main">{children}</div>
      {studioControls}
    </section>
  );
}

export function BlockSummaryStrip({
  action,
  children,
}: {
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="agent-card-summary">
      {children && <div className="agent-card-summary-items">{children}</div>}
      {action}
    </div>
  );
}

export function BlockSummaryStat({
  label,
  value,
  title,
  trend,
}: {
  label: string;
  value: ReactNode;
  title?: string;
  trend?: TrendDirection;
}) {
  return (
    <div className="agent-card-stat">
      <span className="agent-card-stat-label">{label}</span>
      <span
        className="agent-card-stat-val num"
        title={title}
        data-trend={trend}
      >
        {value}
      </span>
    </div>
  );
}

export type FolioStatusValue = 'live' | 'draft' | 'removed' | 'archived';

const FOLIO_STATUS_LABELS: Record<FolioStatusValue, string> = {
  live: 'Live',
  draft: 'Draft',
  removed: 'Removed',
  archived: 'Archived',
};

/** Unified Swiss lifecycle status dot + label shared across Folios sidebar, Chat draft cards, and Studio editor. */
export function FolioStatus({
  status,
  className,
  testId,
}: {
  status: FolioStatusValue;
  className?: string;
  testId?: string;
}) {
  return (
    <span
      className={className ? `folio-status ${className}` : 'folio-status'}
      data-status={status}
      data-testid={testId}
    >
      <span className="folio-status-dot" data-status={status} aria-hidden="true" />
      <span>{FOLIO_STATUS_LABELS[status]}</span>
    </span>
  );
}

/**
 * Width-locked async button label: keeps the resting text in flow (`visibility: hidden` when busy)
 * inside a 1x1 inline-grid so buttons preserve their exact resting pixel width (0px layout shift)
 * while showing a centered 12px monochrome spinner (or calm static dot under reduced motion).
 */
export function BusyButtonLabel({
  busy,
  label,
  busyLabel,
}: {
  busy: boolean;
  label: string;
  busyLabel: string;
}) {
  return (
    <span className="folio-busy-label" data-busy={busy ? 'true' : undefined}>
      <span className="folio-busy-text" aria-hidden={busy || undefined}>
        {label}
      </span>
      {busy && (
        <span className="folio-busy-indicator" role="status" aria-label={busyLabel}>
          <span className="folio-busy-spinner" aria-hidden="true" />
        </span>
      )}
    </span>
  );
}
