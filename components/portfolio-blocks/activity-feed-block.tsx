'use client';

import { useState, type ReactNode } from 'react';
import { ChainLogo, TokenLogo } from '@/components/logo';
import { parseUtcDateMs } from '@/lib/date';
import { explorerTxUrl } from '@/lib/explorer';
import { formatCompactMoney, shortAddress, smallAmountParts } from '@/lib/format';
import { isRawContractSymbol } from '@/lib/portfolio-pages/wallet-identity';
import {
  BlockFrame,
  formatChainName,
  formatIsoStamp,
  UnpricedDash,
  type BlockDensity,
} from './primitives';

export interface ActivityTransferItem {
  timestamp: string;
  direction: 'in' | 'out';
  tokenId: string;
  chain?: string;
  symbol?: string | null;
  logoUrl?: string | null;
  isUnverifiedToken?: boolean;
  amount: string;
  numericAmount?: number | null;
  valueUsd?: number | null;
  unpriced?: boolean;
  counterparty?: string;
  txHash?: string;
  shortTxHash?: string;
}

export interface ActivityFeedBlockProps {
  id?: string;
  title?: string;
  density?: BlockDensity;
  layout?: 'rail' | 'compact';
  chains?: readonly string[];
  chain?: string | null;
  chainLogos?: Record<string, string | null>;
  direction?: 'all' | 'in' | 'out';
  filteredNoiseCount?: number;
  error?: string | null;
  transfers: readonly ActivityTransferItem[];
  studioControls?: ReactNode;
}

const UTC_SHORT_MONTH_DAY = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  month: 'short',
  day: 'numeric',
});

function formatTransferTimestamp(raw: string, density: BlockDensity): string {
  const ts = parseUtcDateMs(raw);
  if (ts === null) return '';
  const d = new Date(ts);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  if (density === 'page') {
    const day = UTC_SHORT_MONTH_DAY.format(d);
    return `${day} · ${hh}:${mm} UTC`;
  }
  const yyyy = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mo}-${dd} ${hh}:${mm} UTC`;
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

function formatCompactQuantity(num: number): string {
  const abs = Math.abs(num);
  const sign = num < 0 ? '−' : '';
  const fmt = (scaled: number, suffix: string) =>
    `${sign}${scaled.toFixed(2).replace(/\.?0+$/, '')}${suffix}`;
  if (abs >= 1e12) return fmt(abs / 1e12, 'T');
  if (abs >= 1e9) return fmt(abs / 1e9, 'B');
  return fmt(abs / 1e6, 'M');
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
    if (Math.abs(parsedNum) >= 1_000_000) {
      const exactTitle = parsedNum.toLocaleString('en-US', { maximumFractionDigits: 4 });
      return (
        <span className="agent-tx-amt" title={exactTitle}>
          {formatCompactQuantity(parsedNum)}
        </span>
      );
    }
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

/**
 * Shared live transfer feed used by both Assistant chat TransferListCard (density="card")
 * and composable Folio `activity-feed` blocks (density="page").
 */
export function ActivityFeedBlock({
  id,
  title,
  density = 'page',
  layout = 'rail',
  chains,
  chain,
  chainLogos,
  direction = 'all',
  filteredNoiseCount = 0,
  error,
  transfers,
  studioControls,
}: ActivityFeedBlockProps) {
  const [expanded, setExpanded] = useState(false);
  const total = transfers.length;
  const collapseLimit = density === 'card' ? 6 : 15;
  const visible = expanded ? transfers : transfers.slice(0, collapseLimit);

  const configuredChains =
    chains && chains.length > 0
      ? [...chains]
      : chain
        ? chain
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
  const defaultChain = configuredChains.length === 1 ? configuredChains[0] : undefined;
  const actualChains = [
    ...new Set(
      transfers
        .map((t) => (t.chain ?? defaultChain)?.trim().toLowerCase())
        .filter((c): c is string => Boolean(c)),
    ),
  ];
  const displayChains = total > 0 ? actualChains : configuredChains.length === 1 ? configuredChains : [];
  const chainLabel =
    displayChains.length > 1
      ? `${displayChains.length} chains`
      : displayChains.length === 1
        ? formatChainName(displayChains[0])
        : '';
  const dirLabel = direction === 'in' ? 'Inflows' : direction === 'out' ? 'Outflows' : '';
  const countLabel =
    density === 'card' && total > 6 && !expanded
      ? `6 of ${total} txs`
      : `${total} ${total === 1 ? 'tx' : 'txs'}`;
  const metaParts = [chainLabel, dirLabel, countLabel].filter(Boolean);
  const metaLabel = metaParts.join(' · ');
  const showFooter = density === 'card' && (filteredNoiseCount > 0 || total > 6);

  const rows = (
    <div className={density === 'card' ? 'agent-card-body' : 'pb-activity-list num'}>
      {error ? (
        <div className={density === 'card' ? 'agent-card-row' : 'pb-empty'}>
          <span className="agent-card-muted">{error}</span>
        </div>
      ) : total === 0 ? (
        <div className={density === 'card' ? 'agent-card-row' : 'pb-empty'}>
          <span className="agent-card-muted">No recent transfers returned.</span>
        </div>
      ) : (
        visible.map((t, idx) => {
          const txChain = (t.chain ?? defaultChain)?.toLowerCase();
          const txChainName = txChain ? formatChainName(txChain) : '';
          const txChainLogo = txChain ? (chainLogos?.[txChain] ?? null) : null;
          const timeLabel = formatTransferTimestamp(t.timestamp, density);
          const fullUtcTitle = formatIsoStamp(t.timestamp) ?? t.timestamp;
          const normalizedHash = normalizeFullTxHash(t.txHash);
          const displayHash = formatDisplayTxHash(t.txHash, t.shortTxHash);
          const txUrl = explorerTxUrl(txChain, normalizedHash);
          const peer = t.counterparty ? shortAddress(t.counterparty) : '';
          const showChainCorner = Boolean(txChain);
          const unverifiedContract =
            Boolean(t.isUnverifiedToken) || isRawContractSymbol(t.symbol, t.tokenId);
          const contractShort = t.tokenId ? shortAddress(t.tokenId) : '';
          const tokenBadgeLabel = unverifiedContract ? '?' : (t.symbol ?? '?');
          const tokenBadgeSize = density === 'page' ? 22 : 20;

          return (
            <div
              className="agent-tx-row pb-activity-row pb-tx-row-composite"
              key={`${t.txHash ?? t.timestamp}:${idx}`}
            >
              <span className="agent-tx-dir" data-direction={t.direction}>
                {t.direction === 'in' ? 'In' : 'Out'}
              </span>
              <span className="pb-tx-composite-badge" data-testid="tx-composite-badge">
                {unverifiedContract ? (
                  <span
                    className="pb-tx-unverified-dot pb-tx-unverified-lg"
                    aria-hidden="true"
                  >
                    ?
                  </span>
                ) : (
                  <TokenLogo
                    src={t.logoUrl}
                    symbol={tokenBadgeLabel}
                    size={tokenBadgeSize}
                  />
                )}
                {showChainCorner && (
                  <span
                    className="pb-tx-corner-chain-wrap"
                    title={txChainName}
                    aria-label={txChainName}
                    data-chain-id={txChain}
                    data-testid="tx-corner-chain"
                  >
                    <ChainLogo
                      src={txChainLogo}
                      name={txChainName}
                      chainId={txChain}
                      size={11}
                      className="pb-tx-corner-chain"
                    />
                  </span>
                )}
              </span>
              <div className="agent-tx-main">
                <div className="agent-tx-top">
                  <span className="agent-tx-symbol pb-tx-symbol-wrap">
                    {density === 'page' && unverifiedContract ? (
                      <>
                        <span className="agent-card-strong">Token</span>
                        {contractShort && (
                          <span
                            className="pb-tx-contract agent-mono"
                            title={t.tokenId}
                          >
                            {contractShort}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="agent-card-strong">
                        {t.symbol ?? contractShort}
                      </span>
                    )}
                    {peer && (
                      <span className="agent-card-muted">
                        {' '}
                        {density === 'page' ? (
                          <>
                            <span className="pb-tx-prep">
                              {t.direction === 'in' ? 'from' : 'to'}
                            </span>{' '}
                            <span className="agent-mono">{peer}</span>
                          </>
                        ) : (
                          <>
                            {t.direction === 'in' ? '←' : '→'}{' '}
                            <span className="agent-mono">{peer}</span>
                          </>
                        )}
                      </span>
                    )}
                  </span>
                </div>
                {(displayHash || timeLabel) && (
                  <div className="agent-tx-sub pb-tx-sub-row">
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
  );

  return (
    <BlockFrame
      density={density}
      layout={layout}
      cardType="transfer-list"
      blockType="activity-feed"
      blockId={id}
      title={title ?? 'Recent Activity'}
      ariaLabel={title ?? 'Recent Activity'}
      meta={metaLabel}
      studioControls={studioControls}
    >
      {rows}
      {showFooter && (
        <div className="agent-card-summary">
          <span className="agent-card-muted">
            {filteredNoiseCount > 0
              ? `Filtered ${filteredNoiseCount} unverified / dust ${filteredNoiseCount === 1 ? 'transfer' : 'transfers'}`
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
}
