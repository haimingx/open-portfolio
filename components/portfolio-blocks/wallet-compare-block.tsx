'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Comparison } from '@/lib/compare';
import { countChains, formatCompactMoney, formatMoney, shortAddress } from '@/lib/format';
import {
  BlockFrame,
  BlockSummaryStat,
  BlockSummaryStrip,
  safeWalletSegment,
  type BlockDensity,
} from './primitives';

export interface WalletCompareSideData {
  id?: string;
  path?: string;
  address?: string;
  label?: string;
  totalUsd?: number;
  debtUsd?: number;
  chainCount?: number;
  criticalCount?: number;
  lowHealthCount?: number;
  age?: string | null;
  topTokens?: Array<{ symbol: string; valueUsd: number }>;
}

export interface WalletCompareBlockProps {
  id?: string;
  title?: string;
  density?: BlockDensity;
  mode?: 'public' | 'studio';
  first?: WalletCompareSideData;
  second?: WalletCompareSideData;
  verdict?: Comparison;
  sharedChains?: readonly string[];
  sharedTokens?: ReadonlyArray<{
    symbol: string;
    firstValueUsd: number;
    secondValueUsd: number;
  }>;
  studioControls?: ReactNode;
}

/**
 * 2-wallet comparison block shared directly between Assistant WalletCompareCard (density="card")
 * and /folio/[slug] / Folio editor pages (density="page").
 */
export function WalletCompareBlock({
  id,
  title,
  density = 'page',
  mode = 'public',
  first,
  second,
  verdict,
  sharedChains = [],
  sharedTokens = [],
  studioControls,
}: WalletCompareBlockProps) {
  if (density === 'card') {
    const aLeads = (first?.totalUsd ?? 0) >= (second?.totalUsd ?? 0);
    const firstSeg = safeWalletSegment(first?.path) ?? safeWalletSegment(first?.address);
    const secondSeg = safeWalletSegment(second?.path) ?? safeWalletSegment(second?.address);
    const compareHref =
      firstSeg && secondSeg
        ? `/${encodeURIComponent(firstSeg)}/vs/${encodeURIComponent(secondSeg)}`
        : null;

    const renderCompareSide = (side: WalletCompareSideData, isAhead: boolean) => {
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

    const hasSummaryStats =
      sharedTokens.length > 0 || (first?.debtUsd ?? 0) > 0 || (second?.debtUsd ?? 0) > 0;

    return (
      <BlockFrame
        density="card"
        cardType="wallet-compare"
        title={title ?? 'Wallet Comparison'}
        meta={`${sharedChains.length} shared ${sharedChains.length === 1 ? 'chain' : 'chains'}`}
      >
        <div className="agent-card-body">
          {first && renderCompareSide(first, aLeads)}
          {second && renderCompareSide(second, !aLeads)}
        </div>
        <BlockSummaryStrip
          action={
            compareHref ? (
              <a
                href={compareHref}
                target="_blank"
                rel="noopener noreferrer"
                className="agent-card-action-link"
              >
                Open full comparison ↗
              </a>
            ) : undefined
          }
        >
          {hasSummaryStats && (
            <>
              {sharedTokens.length > 0 && (
                <BlockSummaryStat
                  label="Shared tokens"
                  value={sharedTokens
                    .slice(0, 4)
                    .map((t) => t.symbol)
                    .join(', ')}
                />
              )}
              {((first?.debtUsd ?? 0) > 0 || (second?.debtUsd ?? 0) > 0) && (
                <BlockSummaryStat
                  label="DeFi debt"
                  value={`${formatCompactMoney(first?.debtUsd ?? 0)} vs ${formatCompactMoney(second?.debtUsd ?? 0)}`}
                />
              )}
            </>
          )}
        </BlockSummaryStrip>
      </BlockFrame>
    );
  }

  if (!first || !second) return null;

  const linkProps =
    mode === 'studio' ? { target: '_blank', rel: 'noopener noreferrer' } : {};
  const firstName = first.label ?? (first.address ? shortAddress(first.address) : 'Wallet A');
  const secondName = second.label ?? (second.address ? shortAddress(second.address) : 'Wallet B');

  const computedValueVerdict: -1 | 0 | 1 =
    verdict?.value ??
    ((first.totalUsd ?? 0) > (second.totalUsd ?? 0)
      ? 1
      : (first.totalUsd ?? 0) < (second.totalUsd ?? 0)
        ? -1
        : 0);
  const computedChainsVerdict: -1 | 0 | 1 =
    verdict?.chains ??
    ((first.chainCount ?? 0) > (second.chainCount ?? 0)
      ? 1
      : (first.chainCount ?? 0) < (second.chainCount ?? 0)
        ? -1
        : 0);
  const computedAgeVerdict: -1 | 0 | 1 = verdict?.age ?? 0;

  const sideClass = (v: -1 | 0 | 1, pos: 1 | -1) =>
    v === -pos ? 'behind' : v === pos ? 'ahead' : '';

  return (
    <BlockFrame
      density="page"
      title={title ?? 'Head-to-Head Breakdown'}
      meta={`${sharedChains.length} shared ${sharedChains.length === 1 ? 'chain' : 'chains'} · ${sharedTokens.length} shared ${sharedTokens.length === 1 ? 'token' : 'tokens'}`}
      ariaLabel={title ?? `${firstName} vs ${secondName}`}
      blockType="wallet-compare"
      blockId={id}
      studioControls={studioControls}
    >
      <div className="pb-compare-ledger num">
        {[
          { side: first, name: firstName, pos: 1 as const },
          { side: second, name: secondName, pos: -1 as const },
        ].map(({ side, name, pos }) => {
          const href = side.path ? `/${side.path}` : null;
          const isBehind = computedValueVerdict === -pos;
          return (
            <div key={side.id ?? name} className="pb-compare-row">
              <div className="pb-compare-head">
                {href ? (
                  <Link
                    href={href}
                    className={`ens-name pb-ens-link pb-compare-badge${isBehind ? ' behind' : ''}`}
                    {...linkProps}
                  >
                    {name}
                  </Link>
                ) : (
                  <span className={`ens-name pb-compare-badge${isBehind ? ' behind' : ''}`}>
                    {name}
                  </span>
                )}
                <span className={`pb-compare-total ${sideClass(computedValueVerdict, pos)}`}>
                  {typeof side.totalUsd === 'number' ? formatMoney(side.totalUsd) : '—'}
                </span>
              </div>
              <div className="pb-compare-facts">
                <span className={sideClass(computedChainsVerdict, pos)}>
                  {countChains(side.chainCount ?? 0)}
                </span>
                {side.age && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className={sideClass(computedAgeVerdict, pos)}>{side.age}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span>Debt {formatMoney(side.debtUsd ?? 0)}</span>
              </div>
              {side.topTokens && side.topTokens.length > 0 && (
                <div className="pb-compare-tokens">
                  {side.topTokens.slice(0, 4).map((t) => (
                    <span key={t.symbol} className="pb-token-tag">
                      {t.symbol} {formatCompactMoney(t.valueUsd)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {sharedTokens.length > 0 && (
        <div className="pb-ledger-group">
          <h3 className="pb-subhead">Shared Assets</h3>
          <table className="pb-table num">
            <thead>
              <tr>
                <th>Asset</th>
                <th>{firstName}</th>
                <th>{secondName}</th>
              </tr>
            </thead>
            <tbody>
              {sharedTokens.map((row) => (
                <tr key={row.symbol}>
                  <td className="strong">{row.symbol}</td>
                  <td>{formatMoney(row.firstValueUsd)}</td>
                  <td>{formatMoney(row.secondValueUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </BlockFrame>
  );
}
