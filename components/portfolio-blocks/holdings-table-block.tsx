'use client';

import { useState, type ReactNode } from 'react';
import { Amount } from '@/components/amount';
import { TokenLogo } from '@/components/logo';
import { Money } from '@/components/money';
import { Price } from '@/components/price';
import { formatCompactMoney, formatMoney } from '@/lib/format';
import {
  AssetBadge,
  BlockFrame,
  formatChainName,
  HoldingAmount,
  UnpricedDash,
  type BlockDensity,
} from './primitives';

const PAGE_PREVIEW_ROWS = 8;

export interface HoldingsTokenItem {
  key: string;
  symbol: string;
  chains?: string[];
  amount?: number;
  priceUsd?: number | null;
  valueUsd: number;
  sharePct?: number;
  logoUrl?: string | null;
  unpriced?: boolean;
}

export interface HoldingsPositionItem {
  key: string;
  protocol: string;
  kind?: string;
  chain: string;
  assets?: string[];
  netUsd: number;
  debtUsd?: number;
  health?: number | null;
  sharePct?: number;
  protocolLogoUrl?: string | null;
}

export interface HoldingsTableBlockProps {
  id?: string;
  title?: string;
  density?: BlockDensity;
  filter?: 'all' | 'unpriced' | 'dust';
  chainFilter?: string | null;
  chainDisplayName?: string | null;
  totalMatchedCount?: number;
  shownTotalUsd?: number;
  tokens: readonly HoldingsTokenItem[];
  positions: readonly HoldingsPositionItem[];
  chainNames?: Record<string, string>;
  onFocusItem?: (kind: 'token' | 'position', key: string) => void;
  studioControls?: ReactNode;
}

/**
 * @container-responsive token & DeFi position ledger shared directly between
 * Assistant HoldingsListCard (density="card") and /folio/[slug] / Folio editor pages (density="page").
 */
export function HoldingsTableBlock({
  id,
  title,
  density = 'page',
  filter = 'all',
  chainFilter = null,
  chainDisplayName = null,
  totalMatchedCount,
  shownTotalUsd,
  tokens,
  positions,
  chainNames = {},
  onFocusItem,
  studioControls,
}: HoldingsTableBlockProps) {
  const [showAllTokens, setShowAllTokens] = useState(false);
  const [showAllPositions, setShowAllPositions] = useState(false);

  const resolveChain = (chainId: string) => chainNames[chainId] ?? formatChainName(chainId);
  const isRowUnpriced = (t: HoldingsTokenItem) =>
    Boolean(t.unpriced) || (filter === 'unpriced' && t.valueUsd === 0);

  if (density === 'card') {
    const visibleTokens = tokens.slice(0, 6);
    const visiblePositions = positions.slice(0, 5);
    const visibleCount = visibleTokens.length + visiblePositions.length;
    const totalMatched = Math.max(totalMatchedCount ?? 0, tokens.length + positions.length);
    const isTruncated = totalMatched > visibleCount;
    const allUnpriced =
      filter === 'unpriced' ||
      (visibleTokens.length > 0 && visiblePositions.length === 0 && visibleTokens.every(isRowUnpriced));

    const computedSubtotal =
      visibleTokens.reduce((sum, t) => sum + (isRowUnpriced(t) ? 0 : t.valueUsd), 0) +
      visiblePositions.reduce((sum, pos) => sum + pos.netUsd, 0);
    const subtotalUsd =
      typeof shownTotalUsd === 'number' && visibleCount === tokens.length + positions.length
        ? shownTotalUsd
        : computedSubtotal;
    const resolvedChainDisplay = chainDisplayName || (chainFilter ? formatChainName(chainFilter) : '');

    let headerMeta: string;
    if (allUnpriced) {
      headerMeta = isTruncated ? `Top ${visibleCount} of ${totalMatched} · No price` : 'No price';
    } else {
      const subtotalText = formatCompactMoney(subtotalUsd);
      if (isTruncated) {
        headerMeta = `Top ${visibleCount} of ${totalMatched} · ${subtotalText}`;
      } else if (resolvedChainDisplay) {
        headerMeta = `${resolvedChainDisplay} · ${subtotalText}`;
      } else {
        headerMeta = subtotalText;
      }
    }

    return (
      <BlockFrame
        density="card"
        cardType="holdings-list"
        title={title ?? 'Holdings'}
        meta={headerMeta}
      >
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
            const rowChains = t.chains?.slice(0, 3).map((ch) => resolveChain(ch)) ?? [];
            const shareText =
              !unpriced && typeof t.sharePct === 'number' && t.sharePct > 0
                ? `${t.sharePct.toFixed(1)}%`
                : '—';
            const inner = (
              <>
                <span className="agent-card-entity">
                  <TokenLogo src={t.logoUrl} symbol={t.symbol} size={20} />
                  <span className="agent-card-entity-text">
                    <span className="agent-card-strong">{t.symbol}</span>
                    {!unpriced && typeof t.sharePct === 'number' && t.sharePct > 0 && (
                      <span className="agent-card-muted agent-holdings-inline-share">
                        {' '}
                        {t.sharePct.toFixed(1)}%
                      </span>
                    )}
                    {rowChains.length > 0 ? (
                      <span className="agent-card-muted"> · {rowChains.join(', ')}</span>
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
              </>
            );
            return (
              <button
                key={t.key}
                type="button"
                className="agent-card-row-btn agent-holdings-cols"
                onClick={() => onFocusItem?.('token', t.key)}
              >
                {inner}
              </button>
            );
          })}
          {visiblePositions.map((pos) => (
            <button
              key={pos.key}
              type="button"
              className="agent-card-row-btn"
              onClick={() => onFocusItem?.('position', pos.key)}
            >
              <span className="agent-card-entity">
                <AssetBadge logoUrl={pos.protocolLogoUrl} label={pos.protocol} size={20} />
                <span className="agent-card-entity-text">
                  <span className="agent-card-strong">{pos.protocol}</span>
                  <span className="agent-card-muted"> · {resolveChain(pos.chain)}</span>
                </span>
              </span>
              <span className="agent-card-right">
                <span className="agent-card-num">{formatMoney(pos.netUsd)}</span>
              </span>
            </button>
          ))}
        </div>
      </BlockFrame>
    );
  }

  // Page density: inherits host .block + sticky .rail editorial ledger grammar.
  const visibleTokens =
    showAllTokens || tokens.length <= PAGE_PREVIEW_ROWS + 1
      ? tokens
      : tokens.slice(0, PAGE_PREVIEW_ROWS);
  const visiblePositions =
    showAllPositions || positions.length <= PAGE_PREVIEW_ROWS + 1
      ? positions
      : positions.slice(0, PAGE_PREVIEW_ROWS);

  const hasTokens = visibleTokens.length > 0;
  const hasPositions = visiblePositions.length > 0;
  const matched = totalMatchedCount ?? tokens.length + positions.length;
  const sectionSubtotal =
    tokens.reduce((s, t) => s + (isRowUnpriced(t) ? 0 : t.valueUsd), 0) +
    positions.reduce((s, p) => s + p.netUsd, 0);
  const metaText = `${chainDisplayName ? `${chainDisplayName} · ` : ''}${matched} ${
    matched === 1 ? 'item' : 'items'
  }`;

  return (
    <BlockFrame
      density="page"
      title={title ?? 'Holdings'}
      subtotal={sectionSubtotal > 0 ? formatMoney(sectionSubtotal) : undefined}
      meta={metaText}
      ariaLabel={title ?? 'Holdings'}
      blockType="holdings-table"
      blockId={id}
      studioControls={studioControls}
    >
      {!hasTokens && !hasPositions && (
        <p className="pb-empty">No matching tokens or DeFi positions for this filter.</p>
      )}

      {hasTokens && (
        <div className="pb-ledger-group">
          {hasPositions && <h3 className="pb-subhead">Tokens</h3>}
          <table className="pb-table num">
            <thead>
              <tr>
                <th>Token</th>
                <th className="pb-col-secondary">Amount</th>
                <th className="pb-col-secondary">Price</th>
                <th>Value</th>
                <th>Share</th>
              </tr>
            </thead>
            <tbody>
              {visibleTokens.map((t) => {
                const unpriced = isRowUnpriced(t);
                const chainSub =
                  !t.chains || t.chains.length === 0
                    ? null
                    : t.chains.length === 1
                      ? resolveChain(t.chains[0])
                      : `${t.chains.length} chains`;
                return (
                  <tr key={t.key}>
                    <td>
                      <span className="asset">
                        <TokenLogo src={t.logoUrl} symbol={t.symbol} size={24} />
                        <span className="text">
                          <span className="strong">{t.symbol}</span>
                          {chainSub && <span className="sub">{chainSub}</span>}
                        </span>
                      </span>
                    </td>
                    <td className="pb-col-secondary">
                      {typeof t.amount === 'number' ? <Amount value={t.amount} /> : '—'}
                    </td>
                    <td className="pb-col-secondary">
                      <Price value={t.priceUsd ?? null} />
                    </td>
                    <td>{unpriced ? <UnpricedDash /> : <Money value={t.valueUsd} />}</td>
                    <td className="quiet">
                      {!unpriced && typeof t.sharePct === 'number'
                        ? `${t.sharePct.toFixed(1)}%`
                        : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {tokens.length > PAGE_PREVIEW_ROWS + 1 && (
            <div className="more">
              <button
                type="button"
                className="quiet-btn"
                onClick={() => setShowAllTokens((v) => !v)}
              >
                {showAllTokens ? 'Show fewer tokens' : `Show all ${tokens.length} tokens`}
              </button>
            </div>
          )}
        </div>
      )}

      {hasPositions && (
        <div className="pb-ledger-group">
          {hasTokens && <h3 className="pb-subhead">DeFi Positions</h3>}
          <table className="pb-table num">
            <thead>
              <tr>
                <th>Protocol</th>
                <th className="pb-col-secondary">Assets</th>
                <th className="pb-col-secondary">Debt</th>
                <th>Net Value</th>
                <th>Share</th>
              </tr>
            </thead>
            <tbody>
              {visiblePositions.map((p) => (
                <tr key={p.key}>
                  <td>
                    <span className="asset">
                      <AssetBadge logoUrl={p.protocolLogoUrl} label={p.protocol} size={24} />
                      <span className="text">
                        <span className="strong">{p.protocol}</span>
                        <span className="sub">
                          {p.kind ? `${p.kind} · ` : ''}
                          {resolveChain(p.chain)}
                          {typeof p.health === 'number' && (
                            <span
                              className={`health${
                                p.health < 1.1 ? ' critical' : p.health < 1.5 ? ' low' : ''
                              }`}
                            >
                              {' '}
                              · HF {p.health.toFixed(2)}
                            </span>
                          )}
                        </span>
                      </span>
                    </span>
                  </td>
                  <td className="pb-col-secondary quiet">
                    {p.assets && p.assets.length > 0 ? p.assets.join(', ') : '—'}
                  </td>
                  <td className="pb-col-secondary">
                    {typeof p.debtUsd === 'number' && p.debtUsd > 0 ? (
                      <Money value={p.debtUsd} />
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>
                    <Money value={p.netUsd} />
                  </td>
                  <td className="quiet">
                    {typeof p.sharePct === 'number' ? `${p.sharePct.toFixed(1)}%` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {positions.length > PAGE_PREVIEW_ROWS + 1 && (
            <div className="more">
              <button
                type="button"
                className="quiet-btn"
                onClick={() => setShowAllPositions((v) => !v)}
              >
                {showAllPositions
                  ? 'Show fewer positions'
                  : `Show all ${positions.length} positions`}
              </button>
            </div>
          )}
        </div>
      )}
    </BlockFrame>
  );
}
