'use client';

import { useState, type ReactNode } from 'react';
import { TokenLogo } from '@/components/logo';
import { Price } from '@/components/price';
import { formatPrice } from '@/lib/format';
import type { ResolvedTokenChartBlock } from '@/lib/portfolio-pages/resolved-types';
import {
  BlockFrame,
  BlockSummaryStat,
  BlockSummaryStrip,
  CompactHoldingAmount,
  formatChainName,
  formatCompactHoldingText,
  formatIsoStamp,
  formatSignedPct,
  titleMentionsWindow,
  type BlockDensity,
} from './primitives';
import {
  EditorialSparkline,
  formatSparkDayUtc,
  type SparklineScrubState,
} from './sparkline';
import {
  computeSeriesDeltaPct,
  resolveDeltaTone,
  resolveSeriesTrend,
} from './trend';

export interface TokenChartBlockProps {
  block: ResolvedTokenChartBlock;
  density?: BlockDensity;
  layout?: 'rail' | 'compact';
  /** Optional chain display fallback used in card density when block.name matches symbol. */
  chainDisplayName?: string | null;
  /** Optional active wallet holding snippet shown as 3rd stat in card density. */
  walletHolding?: { amount: number; valueUsd: number; chains: string[] } | null;
  /** Optional CEX exchange names shown as 3rd stat in card density when no wallet holding or 7d range exists. */
  exchanges?: readonly string[] | null;
  studioControls?: ReactNode;
}

/**
 * Dual-density single-token live quote & 7-day trajectory block shared directly between
 * Assistant TokenPriceCard (`density="card"`) and custom `/folio/[slug]` / Studio (`density="page"`).
 */
export function TokenChartBlock({
  block,
  density = 'page',
  layout = 'rail',
  chainDisplayName,
  walletHolding,
  exchanges,
  studioControls,
}: TokenChartBlockProps) {
  const [scrub, setScrub] = useState<SparklineScrubState | null>(null);
  const symbol = block.symbol || 'TOKEN';
  const distinctName =
    block.name && block.name.trim().toLowerCase() !== symbol.toLowerCase()
      ? block.name.trim()
      : chainDisplayName
        ? formatChainName(chainDisplayName) === chainDisplayName.trim().toUpperCase()
          ? chainDisplayName.trim()
          : formatChainName(chainDisplayName)
        : null;

  const hasSpark = block.points7d.length >= 2;
  const priceUsd = block.priceUsd;
  const deltaUsd = block.change24hUsd;
  const deltaPct = block.change24hPct;
  const delta24hTone = resolveDeltaTone(deltaPct ?? deltaUsd);
  const seriesTrend = hasSpark ? resolveSeriesTrend(block.points7d) : delta24hTone;
  const delta7dPct = hasSpark ? computeSeriesDeltaPct(block.points7d) : null;
  const delta7dUsd = hasSpark
    ? block.points7d[block.points7d.length - 1].value - block.points7d[0].value
    : null;

  const scrubDeltaUsd = scrub && hasSpark ? scrub.value - block.points7d[0].value : null;
  const scrubDeltaPct =
    scrub && hasSpark && block.points7d[0].value > 0 && scrubDeltaUsd !== null
      ? (scrubDeltaUsd / block.points7d[0].value) * 100
      : null;
  const scrubTone = resolveDeltaTone(scrubDeltaPct ?? scrubDeltaUsd);
  const stampTitle = formatIsoStamp(block.updatedAt);

  if (density === 'card') {
    const has7dRange = block.lowUsd !== null && block.highUsd !== null;
    const thirdStat = walletHolding
      ? {
          label: 'Wallet holds',
          title: formatCompactHoldingText(walletHolding.amount, symbol),
          node: <CompactHoldingAmount amount={walletHolding.amount} symbol={symbol} />,
        }
      : has7dRange
        ? {
            label: '7d range',
            title: `${formatPrice(block.lowUsd!)}–${formatPrice(block.highUsd!)}`,
            node: (
              <>
                <Price value={block.lowUsd!} />–<Price value={block.highUsd!} />
              </>
            ),
          }
        : exchanges?.length
          ? {
              label: 'Exchanges',
              title: exchanges.slice(0, 3).join(', '),
              node: exchanges.slice(0, 3).join(', '),
            }
          : null;

    return (
      <BlockFrame
        density="card"
        className="agent-price-card"
        cardType="token-price"
        titleNode={
          <span className="agent-price-id">
            <TokenLogo src={block.logoUrl} symbol={symbol} size={20} />
            <span className="agent-card-strong">{symbol}</span>
            {distinctName && <span className="agent-card-muted">· {distinctName}</span>}
          </span>
        }
        meta={hasSpark ? '7D' : undefined}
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
            {scrub ? (
              <>
                {scrubDeltaPct !== null && (
                  <span
                    className="agent-card-hero-delta num"
                    data-trend={scrubTone}
                    data-testid="price-hero-delta"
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
              (deltaUsd !== null || deltaPct !== null) && (
                <span
                  className="agent-card-hero-delta num"
                  data-trend={delta24hTone}
                  data-testid="price-hero-delta"
                >
                  {deltaUsd !== null ? (
                    <>
                      {deltaUsd >= 0 ? '+' : '−'}
                      <Price value={Math.abs(deltaUsd)} />
                      {deltaPct !== null && ` (${formatSignedPct(deltaPct)})`}
                    </>
                  ) : (
                    formatSignedPct(deltaPct!)
                  )}
                </span>
              )
            )}
          </span>
        </div>
        {hasSpark && (
          <EditorialSparkline
            points={block.points7d}
            highValue={block.highUsd ?? undefined}
            lowValue={block.lowUsd ?? undefined}
            trend={seriesTrend}
            formatAxisValue={(v) => <Price value={v} />}
            formatAxisLabel={formatSparkDayUtc}
            formatScrubLabel={formatSparkDayUtc}
            onScrubChange={setScrub}
          />
        )}
        {(block.price24hAgoUsd !== null ||
          deltaUsd !== null ||
          deltaPct !== null ||
          delta7dPct !== null ||
          thirdStat) && (
          <BlockSummaryStrip>
            <BlockSummaryStat
              label="24h open"
              value={block.price24hAgoUsd !== null ? <Price value={block.price24hAgoUsd} /> : '—'}
            />
            {hasSpark && delta7dPct !== null ? (
              <BlockSummaryStat
                label="7d change"
                trend={seriesTrend}
                value={
                  delta7dUsd !== null ? (
                    <>
                      {delta7dUsd >= 0 ? '+' : '−'}
                      <Price value={Math.abs(delta7dUsd)} />
                      <span className="agent-stat-pct">({formatSignedPct(delta7dPct)})</span>
                    </>
                  ) : (
                    formatSignedPct(delta7dPct)
                  )
                }
              />
            ) : (
              <BlockSummaryStat
                label="24h change"
                trend={delta24hTone}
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
            )}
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
  }

  const headingLabel = block.title ?? (distinctName ? `${symbol} · ${distinctName}` : symbol);
  const showWindowTag = hasSpark && !titleMentionsWindow(headingLabel, '7D');

  const activePrice = scrub ? scrub.value : priceUsd !== null ? priceUsd : null;
  const railSubtotal = activePrice !== null ? <Price value={activePrice} /> : undefined;

  const railMeta: ReactNode = scrub ? (
    <span className="pb-delta-meta num">
      {scrubDeltaPct !== null && (
        <span className="pb-delta-inline" data-trend={scrubTone}>
          {formatSignedPct(scrubDeltaPct)}
        </span>
      )}
      {scrub.label && <span>{scrub.label}</span>}
    </span>
  ) : deltaPct !== null ? (
    <span className="pb-delta-meta num">
      <span className="pb-delta-inline" data-trend={delta24hTone}>
        {formatSignedPct(deltaPct)}
      </span>
      {showWindowTag && <span>7D</span>}
    </span>
  ) : showWindowTag ? (
    '7D'
  ) : undefined;

  return (
    <BlockFrame
      density={density}
      layout={layout}
      titleNode={
        <h2 className="pb-token-chart-heading">
          <TokenLogo src={block.logoUrl} symbol={symbol} size={20} />
          <span>{block.title ?? symbol}</span>
          {!block.title && distinctName && (
            <span className="pb-token-chart-name">· {distinctName}</span>
          )}
        </h2>
      }
      subtotal={railSubtotal}
      meta={railMeta}
      metaTitle={stampTitle}
      ariaLabel={headingLabel}
      blockType="token-chart"
      blockId={block.id}
      studioControls={studioControls}
    >
      {block.unavailable && priceUsd === null ? (
        <p className="pb-empty">Live market quote for {symbol} is currently unavailable.</p>
      ) : (
        <div className="pb-trend-ledger" data-testid={`token-chart-${block.id}`}>
          {hasSpark ? (
            <div className="pb-trend-chart">
              <EditorialSparkline
                points={block.points7d}
                highValue={block.highUsd ?? undefined}
                lowValue={block.lowUsd ?? undefined}
                trend={seriesTrend}
                formatAxisValue={(v) => <Price value={v} />}
                formatAxisLabel={formatSparkDayUtc}
                formatScrubLabel={formatSparkDayUtc}
                onScrubChange={setScrub}
              />
            </div>
          ) : (
            <p className="pb-empty">7-day price series is currently unavailable for {symbol}.</p>
          )}
          <div className="pb-trend-stats num">
            <div className="pb-stat-cell">
              <span className="pb-stat-label">24h Open</span>
              <span className="pb-stat-value">
                {block.price24hAgoUsd !== null ? <Price value={block.price24hAgoUsd} /> : '—'}
              </span>
            </div>
            <div className="pb-stat-cell">
              <span className="pb-stat-label">24h Change</span>
              <span className="pb-stat-value" data-trend={delta24hTone}>
                {deltaPct !== null ? formatSignedPct(deltaPct) : '—'}
              </span>
            </div>
            <div className="pb-stat-cell">
              <span className="pb-stat-label">7d Change</span>
              <span className="pb-stat-value" data-trend={seriesTrend}>
                {delta7dPct !== null
                  ? formatSignedPct(delta7dPct)
                  : delta7dUsd !== null
                    ? `${delta7dUsd >= 0 ? '+' : '−'}${formatPrice(Math.abs(delta7dUsd))}`
                    : '—'}
              </span>
            </div>
            <div className="pb-stat-cell">
              <span className="pb-stat-label">7d Range</span>
              <span
                className="pb-stat-value"
                title={
                  block.lowUsd !== null && block.highUsd !== null
                    ? `${formatPrice(block.lowUsd)}–${formatPrice(block.highUsd)}`
                    : undefined
                }
              >
                {block.lowUsd !== null && block.highUsd !== null ? (
                  <>
                    <Price value={block.lowUsd} />–<Price value={block.highUsd} />
                  </>
                ) : (
                  '—'
                )}
              </span>
            </div>
          </div>
        </div>
      )}
    </BlockFrame>
  );
}
