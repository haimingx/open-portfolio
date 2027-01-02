'use client';

import type { ReactNode } from 'react';
import { formatCompactMoney, formatMoney } from '@/lib/format';
import {
  BlockFrame,
  BlockSummaryStat,
  BlockSummaryStrip,
  formatChainName,
  type BlockDensity,
} from './primitives';

export interface DefiRiskDebtPosition {
  key: string;
  protocol: string;
  kind?: string;
  chain: string;
  chainName?: string;
  debtUsd: number;
  health: number | null;
  liquidationBufferPct?: number | null;
  severity: 'critical' | 'low' | null;
  supplied?: Array<{ symbol: string; valueUsd: number }>;
  borrowed?: Array<{ symbol: string; valueUsd: number }>;
}

export interface DefiRiskBlockProps {
  id?: string;
  title?: string;
  density?: BlockDensity;
  totalDebtUsd?: number;
  largestHolding?: { name: string; valueUsd: number; sharePct: number } | null;
  largestChain?: { name: string; sharePct: number } | null;
  criticalCount?: number;
  lowHealthCount?: number;
  unpricedCount?: number;
  zeroPriceCount?: number;
  debtPositions?: readonly DefiRiskDebtPosition[];
  showHealthySummary?: boolean;
  onFocusPosition?: (key: string) => void;
  studioControls?: ReactNode;
}

/**
 * Debt, health factor, liquidation buffer, and concentration block shared directly between
 * Assistant RiskAlertCard (density="card") and /folio/[slug] / Folio editor pages (density="page").
 */
export function DefiRiskBlock({
  id,
  title,
  density = 'page',
  totalDebtUsd = 0,
  largestHolding = null,
  largestChain = null,
  criticalCount = 0,
  lowHealthCount = 0,
  unpricedCount = 0,
  zeroPriceCount = 0,
  debtPositions = [],
  showHealthySummary = true,
  onFocusPosition,
  studioControls,
}: DefiRiskBlockProps) {
  const unpricedTotal = unpricedCount + zeroPriceCount;

  if (density === 'card') {
    const statusNode = criticalCount ? (
      <span className="agent-card-head-meta agent-health-critical">
        {criticalCount} critical
      </span>
    ) : lowHealthCount ? (
      <span className="agent-card-head-meta agent-health-low">
        {lowHealthCount} low health
      </span>
    ) : debtPositions.length > 0 ? (
      <span className="agent-card-head-meta">{debtPositions.length} borrowed</span>
    ) : (
      <span className="agent-card-head-meta">No DeFi debt</span>
    );

    return (
      <BlockFrame
        density="card"
        cardType="risk-alert"
        title={title ?? 'Risk Diagnosis'}
        meta={statusNode}
      >
        {debtPositions.length > 0 && (
          <div className="agent-card-body">
            {debtPositions.slice(0, 4).map((pos) => {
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
                  onClick={() => onFocusPosition?.(pos.key)}
                >
                  <span className="agent-risk-main">
                    <span className="agent-risk-title">
                      <span className="agent-card-strong">{pos.protocol}</span>
                      <span className="agent-card-muted">
                        {' '}
                        · {pos.chainName ?? formatChainName(pos.chain)}
                      </span>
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
        <BlockSummaryStrip>
          {largestHolding && (
            <BlockSummaryStat
              label="Top holding"
              value={`${largestHolding.name} (${largestHolding.sharePct}%)`}
            />
          )}
          {largestChain && (
            <BlockSummaryStat
              label="Top chain"
              value={`${largestChain.name} (${largestChain.sharePct}%)`}
            />
          )}
          <BlockSummaryStat label="Total debt" value={formatMoney(totalDebtUsd)} />
          {unpricedTotal > 0 && <BlockSummaryStat label="Unpriced" value={unpricedTotal} />}
        </BlockSummaryStrip>
      </BlockFrame>
    );
  }

  // Page density: inherits host .block + sticky .rail editorial ledger grammar.
  const railMetaParts: string[] = [];
  if (criticalCount > 0) railMetaParts.push(`${criticalCount} critical`);
  if (lowHealthCount > 0) railMetaParts.push(`${lowHealthCount} low HF`);
  if (railMetaParts.length === 0) {
    railMetaParts.push(
      debtPositions.length > 0 ? `${debtPositions.length} borrowed` : 'No active debt',
    );
  }

  return (
    <BlockFrame
      density="page"
      title={title ?? 'DeFi & Concentration Risk'}
      subtotal={totalDebtUsd > 0 ? `${formatMoney(totalDebtUsd)} debt` : '$0 debt'}
      meta={railMetaParts.join(' · ')}
      ariaLabel={title ?? 'DeFi & Concentration Risk'}
      blockType="defi-risk"
      blockId={id}
      studioControls={studioControls}
    >
      <div className="pb-risk-overview num">
        <div className="pb-stat-cell">
          <span className="pb-stat-label">Top Holding</span>
          <span className="pb-stat-value">
            {largestHolding ? `${largestHolding.sharePct.toFixed(1)}%` : '—'}
          </span>
          {largestHolding && <span className="pb-stat-sub">{largestHolding.name}</span>}
        </div>
        <div className="pb-stat-cell">
          <span className="pb-stat-label">Top Chain</span>
          <span className="pb-stat-value">
            {largestChain ? `${largestChain.sharePct.toFixed(1)}%` : '—'}
          </span>
          {largestChain && <span className="pb-stat-sub">{largestChain.name}</span>}
        </div>
        <div className="pb-stat-cell">
          <span className="pb-stat-label">Total Debt</span>
          <span className="pb-stat-value">{formatMoney(totalDebtUsd)}</span>
        </div>
        {unpricedTotal > 0 && (
          <div className="pb-stat-cell">
            <span className="pb-stat-label">Unpriced Tokens</span>
            <span className="pb-stat-value">{unpricedTotal}</span>
          </div>
        )}
      </div>

      {debtPositions.length > 0 ? (
        <table className="pb-table num">
          <thead>
            <tr>
              <th>Position</th>
              <th>Debt</th>
              <th className="pb-col-secondary">Buffer</th>
              <th>Health</th>
            </tr>
          </thead>
          <tbody>
            {debtPositions.map((pos) => (
              <tr key={pos.key}>
                <td>
                  <span className="strong">
                    {pos.protocol}
                    {pos.kind ? ` · ${pos.kind}` : ''}
                  </span>
                  <span className="sub">
                    {pos.chainName ?? formatChainName(pos.chain)}
                    {pos.borrowed && pos.borrowed.length > 0
                      ? ` · Borrowed ${pos.borrowed.map((b) => b.symbol).join(', ')}`
                      : ''}
                  </span>
                </td>
                <td>{formatMoney(pos.debtUsd)}</td>
                <td className="pb-col-secondary quiet">
                  {typeof pos.liquidationBufferPct === 'number'
                    ? `${pos.liquidationBufferPct.toFixed(1)}%`
                    : '—'}
                </td>
                <td>
                  <span className={`strong health${pos.severity ? ` ${pos.severity}` : ''}`}>
                    {pos.health !== null ? pos.health.toFixed(2) : '—'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        showHealthySummary && (
          <p className="pb-risk-healthy">
            No active borrowed DeFi positions detected in this scope.
          </p>
        )
      )}
    </BlockFrame>
  );
}
