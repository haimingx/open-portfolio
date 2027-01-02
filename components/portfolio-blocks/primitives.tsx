'use client';

import { useState, type ReactNode } from 'react';
import {
  formatAmount,
  formatCompactMoney,
  formatDay,
  formatStamp,
  smallAmountParts,
} from '@/lib/format';
import { parseUtcDateMs } from '@/lib/portfolio-agent/context';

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

const WALLET_SEGMENT_RE =
  /^(0x[a-fA-F0-9]{40}|[a-zA-Z0-9-]{1,63}(\.[a-zA-Z0-9-]{1,63})*\.eth)$/;

export function safeWalletSegment(value?: string | null): string | null {
  const trimmed = value?.trim();
  return trimmed && WALLET_SEGMENT_RE.test(trimmed) ? trimmed : null;
}

export function formatChainName(raw?: string | null): string {
  if (!raw) return '';
  const lower = raw.trim().toLowerCase();
  return BLOCK_CHAIN_NAMES[lower] ?? raw.trim().toUpperCase();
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
  layout?: 'rail' | 'full';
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

  if (layout === 'full') {
    const classes = className ? `pb-block-full ${className}` : 'pb-block-full';
    const hasHead = Boolean(titleNode || title || meta || studioControls);
    return (
      <section
        className={classes}
        data-block-type={blockType}
        data-block-id={blockId}
        aria-label={ariaLabel ?? (typeof title === 'string' ? title : undefined)}
      >
        {hasHead && (
          <div className="pb-full-head">
            <div className="pb-full-head-main">
              {titleNode !== undefined ? titleNode : title ? <h2>{title}</h2> : null}
              {meta !== undefined && (
                <span className="pb-full-meta num" title={metaTitle}>
                  {meta}
                </span>
              )}
            </div>
            {studioControls}
          </div>
        )}
        {children}
      </section>
    );
  }

  const classes = className ? `block pb-block ${className}` : 'block pb-block';
  return (
    <section
      className={classes}
      data-block-type={blockType}
      data-block-id={blockId}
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
        {studioControls}
      </div>
      <div className="pb-block-main">{children}</div>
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
}: {
  label: string;
  value: ReactNode;
  title?: string;
}) {
  return (
    <div className="agent-card-stat">
      <span className="agent-card-stat-label">{label}</span>
      <span className="agent-card-stat-val" title={title}>
        {value}
      </span>
    </div>
  );
}
