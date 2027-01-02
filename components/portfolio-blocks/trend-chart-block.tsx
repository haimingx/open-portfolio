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
  titleMentionsWindow,
  type BlockDensity,
} from './primitives';
import {
  EditorialSparkline,
  formatSparkDateTimeUtc,
  formatSparkDayUtc,
  type SparklinePoint,
  type SparklineScrubState,
} from './sparkline';
import { resolveDeltaTone, resolveSeriesTrend } from './trend';

export interface TrendChartBlockProps {
  id?: string;
  title?: string;
  density?: BlockDensity;
  layout?: 'rail' | 'compact';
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
 * and custom /folio/[slug] / Folio editor pages (density="page").
 */
export function TrendChartBlock({
  id,
  title,
  density = 'page',
  layout = 'rail',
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
  const changeTone = resolveDeltaTone(deltaPct ?? deltaUsd);
  const seriesTrend =
    validPoints.length >= 2 ? resolveSeriesTrend(validPoints) : changeTone;

  const scrubDeltaUsd =
    scrub && validPoints.length >= 2 ? scrub.value - validPoints[0].value : null;
  const scrubDeltaPct =
    scrub && validPoints.length >= 2 && validPoints[0].value > 0 && scrubDeltaUsd !== null
      ? (scrubDeltaUsd / validPoints[0].value) * 100
      : null;
  const scrubTone = resolveDeltaTone(scrubDeltaPct ?? scrubDeltaUsd);

  const windowStart = formatIsoStamp(startTime ?? validPoints[0]?.time);
  const windowEnd = formatIsoStamp(endTime ?? validPoints[validPoints.length - 1]?.time);
  const windowTooltip =
    windowStart && windowEnd ? `${windowStart} – ${windowEnd}` : windowEnd ?? undefined;

  if (density === 'card') {
    const cardTitle = title ?? 'Portfolio Value';
    const cardMeta = titleMentionsWindow(cardTitle, '7D') ? undefined : '7D';
    const heroVal = scrub
      ? formatMoney(scrub.value)
      : typeof endUsd === 'number'
        ? formatMoney(endUsd)
        : '—';

    return (
      <BlockFrame
        density="card"
        cardType="value-trend"
        title={cardTitle}
        meta={cardMeta}
        metaTitle={windowTooltip}
      >
        <div className="agent-card-hero">
          <span className="agent-card-hero-main">
            <span className="agent-card-hero-val">{heroVal}</span>
            {scrub ? (
              <>
                {scrubDeltaPct !== null && (
                  <span
                    className="agent-card-hero-delta num"
                    data-trend={scrubTone}
                    data-testid="trend-hero-delta"
                  >
                    {formatSignedPct(scrubDeltaPct)}
                  </span>
                )}
                {scrub.label && (
                  <span className="agent-spark-scrub-tag" data-testid="spark-scrub-tag">
                    {scrub.label}
                  </span>
                )}
              </>
            ) : (
              (typeof deltaUsd === 'number' || typeof deltaPct === 'number') && (
                <span
                  className="agent-card-hero-delta num"
                  data-trend={changeTone}
                  data-testid="trend-hero-delta"
                >
                  {typeof deltaUsd === 'number'
                    ? `${formatSignedCompactUsd(deltaUsd)}${
                        typeof deltaPct === 'number' ? ` (${formatSignedPct(deltaPct)})` : ''
                      }`
                    : formatSignedPct(deltaPct!)}
                </span>
              )
            )}
          </span>
        </div>
        {validPoints.length >= 2 && (
          <EditorialSparkline
            points={validPoints}
            highValue={highUsd}
            lowValue={lowUsd}
            trend={seriesTrend}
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
            trend={changeTone}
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

  const pageTitle = title ?? 'Portfolio Value';
  const showPageWindow = !titleMentionsWindow(pageTitle, '7D');

  const railMeta: ReactNode = scrub?.label ? (
    <span className="pb-delta-meta num">
      {scrubDeltaPct !== null && (
        <span className="pb-delta-inline" data-trend={scrubTone}>
          {formatSignedPct(scrubDeltaPct)}
        </span>
      )}
      <span>{scrub.label}</span>
    </span>
  ) : typeof deltaPct === 'number' && typeof deltaUsd === 'number' ? (
    <span className="pb-delta-meta num">
      <span className="pb-delta-inline" data-trend={changeTone}>
        {`${formatSignedCompactUsd(deltaUsd)} (${formatSignedPct(deltaPct)})`}
      </span>
      {showPageWindow && <span>7D</span>}
    </span>
  ) : showPageWindow ? (
    '7D'
  ) : undefined;

  return (
    <BlockFrame
      density="page"
      layout={layout}
      title={pageTitle}
      subtotal={railSubtotal}
      meta={railMeta}
      metaTitle={windowTooltip}
      ariaLabel={pageTitle}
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
              trend={seriesTrend}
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
              <span className="pb-stat-value" data-trend={changeTone}>
                {typeof deltaPct === 'number'
                  ? `${deltaPct >= 0 ? '+' : '−'}${Math.abs(deltaPct).toFixed(1)}%`
                  : '—'}
              </span>
            </div>
            <div className="pb-stat-cell">
              <span className="pb-stat-label">7d Range</span>
              <span
                className="pb-stat-value"
                title={hasRange ? `${formatMoney(lowUsd!)}–${formatMoney(highUsd!)}` : undefined}
              >
                {hasRange ? `${formatRankMoney(lowUsd!)}–${formatRankMoney(highUsd!)}` : '—'}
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
