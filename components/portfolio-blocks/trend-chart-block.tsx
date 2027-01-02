'use client';

import { useState, type ReactNode } from 'react';
import { formatCompactMoney, formatMoney, formatRankMoney } from '@/lib/format';
import {
  BlockFrame,
  BlockSummaryStat,
  BlockSummaryStrip,
  formatIsoStamp,
  formatSignedCompactUsd,
  formatSignedPct,
  type BlockDensity,
} from './primitives';
import {
  EditorialSparkline,
  formatSparkDateTimeUtc,
  formatSparkDayUtc,
  type SparklinePoint,
  type SparklineScrubState,
} from './sparkline';

export interface TrendChartBlockProps {
  id?: string;
  title?: string;
  density?: BlockDensity;
  points: ReadonlyArray<SparklinePoint>;
  startTime?: string | null;
  endTime?: string | null;
  startUsd?: number;
  endUsd?: number;
  deltaUsd?: number;
  deltaPct?: number | null;
  highUsd?: number;
  lowUsd?: number;
  maxDrawdownPct?: number;
  studioControls?: ReactNode;
}

/**
 * 7-Day Value Trend block shared directly between Assistant ValueTrendCard (density="card")
 * and custom /p/[slug] / Studio pages (density="page").
 */
export function TrendChartBlock({
  id,
  title,
  density = 'page',
  points,
  startTime,
  endTime,
  startUsd,
  endUsd,
  deltaUsd,
  deltaPct,
  highUsd,
  lowUsd,
  maxDrawdownPct,
  studioControls,
}: TrendChartBlockProps) {
  const [scrub, setScrub] = useState<SparklineScrubState | null>(null);
  const validPoints = points.filter((p) => Number.isFinite(p.value));
  const hasRange = typeof lowUsd === 'number' && typeof highUsd === 'number';

  const windowStart = formatIsoStamp(startTime ?? validPoints[0]?.time);
  const windowEnd = formatIsoStamp(endTime ?? validPoints[validPoints.length - 1]?.time);
  const windowTooltip =
    windowStart && windowEnd ? `${windowStart} – ${windowEnd}` : windowEnd ?? undefined;

  if (density === 'card') {
    const heroVal = scrub
      ? formatMoney(scrub.value)
      : typeof endUsd === 'number'
        ? formatMoney(endUsd)
        : '—';

    return (
      <BlockFrame
        density="card"
        cardType="value-trend"
        title={title ?? '7-Day Trend'}
        meta="7D"
        metaTitle={windowTooltip}
      >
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
        {validPoints.length >= 2 && (
          <EditorialSparkline
            points={validPoints}
            highValue={highUsd}
            lowValue={lowUsd}
            formatAxisValue={(v) => formatCompactMoney(v)}
            formatAxisLabel={formatSparkDayUtc}
            formatScrubLabel={formatSparkDateTimeUtc}
            onScrubChange={setScrub}
          />
        )}
        <BlockSummaryStrip>
          <BlockSummaryStat
            label="7d start"
            value={typeof startUsd === 'number' ? formatCompactMoney(startUsd) : '—'}
          />
          <BlockSummaryStat
            label="7d change"
            value={
              typeof deltaUsd === 'number' ? (
                <>
                  {formatSignedCompactUsd(deltaUsd)}
                  {typeof deltaPct === 'number' && (
                    <span className="agent-stat-pct">({formatSignedPct(deltaPct)})</span>
                  )}
                </>
              ) : typeof deltaPct === 'number' ? (
                formatSignedPct(deltaPct)
              ) : (
                '—'
              )
            }
          />
          {hasRange && (
            <BlockSummaryStat
              label="7d range"
              value={`${formatCompactMoney(lowUsd!)}–${formatCompactMoney(highUsd!)}`}
            />
          )}
          <BlockSummaryStat
            label="Max drawdown"
            value={typeof maxDrawdownPct === 'number' ? `−${maxDrawdownPct.toFixed(2)}%` : '—'}
          />
        </BlockSummaryStrip>
      </BlockFrame>
    );
  }

  const railSubtotal = scrub
    ? formatMoney(scrub.value)
    : typeof endUsd === 'number'
      ? formatMoney(endUsd)
      : undefined;

  const railMeta = scrub?.label
    ? scrub.label
    : typeof deltaPct === 'number' && typeof deltaUsd === 'number'
      ? `${formatSignedCompactUsd(deltaUsd)} (${formatSignedPct(deltaPct)})`
      : 'Last 7 days';

  return (
    <BlockFrame
      density="page"
      title={title ?? '7-Day Value Trend'}
      subtotal={railSubtotal}
      meta={railMeta}
      metaTitle={windowTooltip}
      ariaLabel={title ?? '7-Day Value Trend'}
      blockType="trend-chart"
      blockId={id}
      studioControls={studioControls}
    >
      {validPoints.length < 2 ? (
        <p className="pb-empty">7-day valuation history is currently unavailable.</p>
      ) : (
        <div className="pb-trend-ledger">
          <div className="pb-trend-chart">
            <EditorialSparkline
              points={validPoints}
              highValue={highUsd}
              lowValue={lowUsd}
              formatAxisValue={(v) => formatRankMoney(v)}
              formatAxisLabel={formatSparkDayUtc}
              formatScrubLabel={formatSparkDateTimeUtc}
              onScrubChange={setScrub}
            />
          </div>
          <div className="pb-trend-stats num">
            <div className="pb-stat-cell">
              <span className="pb-stat-label">7d Start</span>
              <span className="pb-stat-value">
                {typeof startUsd === 'number' ? formatMoney(startUsd) : '—'}
              </span>
            </div>
            <div className="pb-stat-cell">
              <span className="pb-stat-label">7d Change</span>
              <span className="pb-stat-value">
                {typeof deltaPct === 'number'
                  ? `${deltaPct >= 0 ? '+' : '−'}${Math.abs(deltaPct).toFixed(1)}%`
                  : '—'}
              </span>
            </div>
            <div className="pb-stat-cell">
              <span className="pb-stat-label">7d High</span>
              <span className="pb-stat-value">
                {typeof highUsd === 'number' ? formatMoney(highUsd) : '—'}
              </span>
            </div>
            <div className="pb-stat-cell">
              <span className="pb-stat-label">7d Low</span>
              <span className="pb-stat-value">
                {typeof lowUsd === 'number' ? formatMoney(lowUsd) : '—'}
              </span>
            </div>
            <div className="pb-stat-cell">
              <span className="pb-stat-label">Max Drawdown</span>
              <span className="pb-stat-value">
                {typeof maxDrawdownPct === 'number' ? `−${maxDrawdownPct.toFixed(1)}%` : '—'}
              </span>
            </div>
          </div>
        </div>
      )}
    </BlockFrame>
  );
}
