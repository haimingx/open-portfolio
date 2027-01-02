'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { TokenLogo } from '@/components/logo';
import { Price } from '@/components/price';
import { buildLensQueryString } from '@/lib/portfolio-pages/lens-url';
import type { ResolvedMarketBenchmarkBlock } from '@/lib/portfolio-pages/resolved-types';
import {
  BlockFrame,
  formatSignedPct,
  type BlockDensity,
} from './primitives';
import { EditorialSparkline, formatSparkDayUtc } from './sparkline';
import { resolveDeltaTone, resolveSeriesTrend } from './trend';

export interface MarketBenchmarkBlockProps {
  block: ResolvedMarketBenchmarkBlock;
  density?: BlockDensity;
  layout?: 'rail' | 'compact';
  pivotSlug?: string;
  activeToken?: string | null;
  preserveAddresses?: readonly string[];
  preserveVs?: string | null;
  studioControls?: ReactNode;
}

function BenchmarkPrice({ value }: { value: number }) {
  if (!Number.isFinite(value)) return <>—</>;
  const abs = Math.abs(value);
  if (abs >= 1_000) {
    return (
      <>
        {value.toLocaleString('en-US', {
          style: 'currency',
          currency: 'USD',
          maximumFractionDigits: 0,
        })}
      </>
    );
  }
  if (abs >= 1) {
    return (
      <>
        {value.toLocaleString('en-US', {
          style: 'currency',
          currency: 'USD',
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}
      </>
    );
  }
  if (abs >= 0.01) {
    return (
      <>
        {value.toLocaleString('en-US', {
          style: 'currency',
          currency: 'USD',
          minimumFractionDigits: 2,
          maximumFractionDigits: 4,
        })}
      </>
    );
  }
  return <Price value={value} />;
}

export function MarketBenchmarkBlock({
  block,
  density = 'page',
  layout = 'rail',
  pivotSlug,
  activeToken,
  preserveAddresses,
  preserveVs,
  studioControls,
}: MarketBenchmarkBlockProps) {
  const title = block.title ?? 'Market Benchmarks';
  const meta = `${block.items.length} ${block.items.length === 1 ? 'asset' : 'assets'}`;
  const normalizedActive = activeToken?.trim().toUpperCase() || null;

  return (
    <BlockFrame
      density={density}
      layout={layout}
      title={title}
      meta={meta}
      ariaLabel={title}
      blockType="market-benchmark"
      blockId={block.id}
      studioControls={studioControls}
    >
      <div
        className="pb-bench-grid num"
        data-count={block.items.length}
        data-testid={`market-benchmark-${block.id}`}
      >
        {block.items.map((item) => {
          const hasSpark = block.includeTrend && item.points7d.length >= 2;
          const delta24hTone = resolveDeltaTone(item.change24hPct);
          const seriesTrend = hasSpark ? resolveSeriesTrend(item.points7d) : delta24hTone;
          const isActive = Boolean(
            normalizedActive && item.symbol.toUpperCase() === normalizedActive,
          );

          const tileContent = (
            <>
              <div className="pb-bench-head">
                <span className="pb-bench-id">
                  <TokenLogo src={item.logoUrl} symbol={item.symbol} size={20} />
                  <span className="pb-bench-symbol">{item.symbol}</span>
                </span>
                {item.change24hPct !== null ? (
                  <span className="pb-bench-delta" data-trend={delta24hTone}>
                    {formatSignedPct(item.change24hPct)}
                  </span>
                ) : item.unavailable ? (
                  <span className="pb-bench-muted">Unavailable</span>
                ) : null}
              </div>

              <div className="pb-bench-price">
                {item.priceUsd !== null ? <BenchmarkPrice value={item.priceUsd} /> : '—'}
              </div>

              {hasSpark && (
                <div className="pb-bench-spark">
                  <EditorialSparkline
                    points={item.points7d}
                    highValue={item.highUsd ?? undefined}
                    lowValue={item.lowUsd ?? undefined}
                    trend={seriesTrend}
                    formatAxisValue={(v) => <BenchmarkPrice value={v} />}
                    formatAxisLabel={formatSparkDayUtc}
                    formatScrubLabel={formatSparkDayUtc}
                  />
                </div>
              )}

              {item.lowUsd !== null && item.highUsd !== null && (
                <div className="pb-bench-range">
                  <span className="pb-bench-range-tag">7d</span>
                  <span className="pb-bench-range-vals">
                    <BenchmarkPrice value={item.lowUsd} />–<BenchmarkPrice value={item.highUsd} />
                  </span>
                </div>
              )}
            </>
          );

          if (pivotSlug) {
            const qs = buildLensQueryString({
              addresses: preserveAddresses,
              vs: preserveVs,
              tokens: [item.symbol],
            });
            return (
              <Link
                key={item.symbol}
                href={`/folio/${encodeURIComponent(pivotSlug)}${qs}`}
                prefetch={false}
                className="pb-bench-tile pb-bench-tile-link"
                data-active={isActive ? 'true' : undefined}
                data-benchmark-symbol={item.symbol}
                aria-current={isActive ? 'page' : undefined}
                title={`Focus ${item.symbol} chart`}
              >
                {tileContent}
              </Link>
            );
          }

          return (
            <div
              key={item.symbol}
              className="pb-bench-tile"
              data-active={isActive ? 'true' : undefined}
              data-benchmark-symbol={item.symbol}
            >
              {tileContent}
            </div>
          );
        })}
      </div>
    </BlockFrame>
  );
}
