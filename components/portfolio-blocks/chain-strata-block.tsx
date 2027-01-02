'use client';

import type { ReactNode } from 'react';
import { Layers, StoryLayers } from '@/components/layers';
import { ChainLogo, ChainPile } from '@/components/logo';
import { cardRamp } from '@/lib/card';
import { countChains, formatDay, formatMoney } from '@/lib/format';
import type { Others } from '@/lib/portfolio';
import type { PagePalette } from '@/lib/portfolio-pages/constants';
import type { ResolvedChainStrataBlock } from '@/lib/portfolio-pages/resolved-types';
import { BlockFrame, formatChainName, STRATA_STEPS, type BlockDensity } from './primitives';

export interface ChainStrataBarItem {
  id: string;
  name: string;
  valueUsd?: number;
  sharePct: number;
  logoUrl?: string | null;
}

export interface ChainStrataBarProps {
  chains: readonly ChainStrataBarItem[];
  others?: Others | null;
  density?: BlockDensity;
  palette?: PagePalette;
  maxLegendItems?: number;
  onSelectChain?: (chainId: string) => void;
}

/**
 * Compact proportional strata bar + legend shared directly between WalletSummaryCard (density="card")
 * and ChainStrataBlock variant="bar" (density="page").
 */
export function ChainStrataBar({
  chains,
  others = null,
  density = 'page',
  palette,
  maxLegendItems,
  onSelectChain,
}: ChainStrataBarProps) {
  if (chains.length === 0 && !others) return null;

  if (density === 'card') {
    const legendLimit = maxLegendItems ?? 4;
    return (
      <div className="agent-card-chain-block">
        <div className="agent-strata-bar" role="group" aria-label="Chain allocation">
          {chains.map((c, idx) => {
            const step = STRATA_STEPS[Math.min(idx, STRATA_STEPS.length - 1)];
            const segStyle = {
              flex: `${Math.max(1, c.sharePct)} 0 0`,
              background: `var(--l${step})`,
            };
            const label = c.name || formatChainName(c.id);
            if (onSelectChain) {
              return (
                <button
                  key={c.id}
                  type="button"
                  className="agent-strata-seg"
                  style={segStyle}
                  title={`${label} · ${c.sharePct.toFixed(1)}%`}
                  aria-label={`Filter by ${label} (${c.sharePct.toFixed(1)}%)`}
                  onClick={() => onSelectChain(c.id)}
                />
              );
            }
            return (
              <span
                key={c.id}
                className="agent-strata-seg"
                style={segStyle}
                title={`${label} · ${c.sharePct.toFixed(1)}%`}
              />
            );
          })}
        </div>
        <div className="agent-chain-legend">
          {chains.slice(0, legendLimit).map((c, idx) => {
            const step = STRATA_STEPS[Math.min(idx, STRATA_STEPS.length - 1)];
            const label = c.name || formatChainName(c.id);
            if (onSelectChain) {
              return (
                <button
                  key={c.id}
                  type="button"
                  className="agent-strata-legend-btn"
                  onClick={() => onSelectChain(c.id)}
                >
                  <span
                    className="agent-strata-swatch"
                    style={{ background: `var(--l${step})` }}
                    aria-hidden="true"
                  />
                  <span>{label}</span>
                  <span className="agent-card-muted">{c.sharePct.toFixed(1)}%</span>
                </button>
              );
            }
            return (
              <span key={c.id} className="agent-strata-legend-item">
                <span
                  className="agent-strata-swatch"
                  style={{ background: `var(--l${step})` }}
                  aria-hidden="true"
                />
                <span>{label}</span>
                <span className="agent-card-muted">{c.sharePct.toFixed(1)}%</span>
              </span>
            );
          })}
        </div>
      </div>
    );
  }

  const rampColors = palette ? cardRamp(palette, chains.length) : null;
  const colorFor = (idx: number) => {
    if (rampColors && rampColors.length > 0) {
      return rampColors[rampColors.length - 1 - idx] ?? 'var(--l6)';
    }
    const step = STRATA_STEPS[Math.min(idx, STRATA_STEPS.length - 1)];
    return `var(--l${step})`;
  };

  return (
    <div className="pb-strata-bar-wrap">
      <div className="pb-strata-bar" role="img" aria-label="Chain allocation bar">
        {chains.map((c, idx) => (
          <span
            key={c.id}
            className="pb-strata-bar-seg"
            title={`${c.name}: ${c.sharePct.toFixed(1)}%`}
            style={{
              flex: `${Math.max(c.sharePct, 0.5)} 1 0`,
              background: colorFor(idx),
            }}
          />
        ))}
        {others && (
          <span
            className="pb-strata-bar-seg"
            title={`Other ${others.chains.length} chains: ${others.share.toFixed(1)}%`}
            style={{
              flex: `${Math.max(others.share, 0.5)} 1 0`,
              background: 'var(--l7)',
            }}
          />
        )}
      </div>
      <div className="pb-strata-legend num">
        {chains.map((c, idx) => (
          <div key={c.id} className="pb-strata-legend-row">
            <span className="pb-strata-legend-left">
              <span
                className="pb-swatch"
                style={{ background: colorFor(idx) }}
                aria-hidden="true"
              />
              <ChainLogo src={c.logoUrl ?? null} name={c.name} />
              <span className="name-label">{c.name}</span>
            </span>
            <span className="pb-strata-legend-right">
              {typeof c.valueUsd === 'number' && <span>{formatMoney(c.valueUsd)}</span>}
              <span className="pb-muted">{c.sharePct.toFixed(1)}%</span>
            </span>
          </div>
        ))}
        {others && (
          <div className="pb-strata-legend-row">
            <span className="pb-strata-legend-left">
              <span className="pb-swatch" style={{ background: 'var(--l7)' }} aria-hidden="true" />
              <ChainPile chains={others.chains} />
              <span className="name-label">Other {others.chains.length} chains</span>
            </span>
            <span className="pb-strata-legend-right">
              <span>{formatMoney(others.value)}</span>
              <span className="pb-muted">{others.share.toFixed(1)}%</span>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export interface ChainStrataBlockProps {
  block: ResolvedChainStrataBlock;
  palette: PagePalette;
  density?: BlockDensity;
  /** Seamless mode renders host Layers/StoryLayers edge-to-edge directly inside .stage beneath .lead. */
  seamless?: boolean;
  onSelectChain?: (chainId: string) => void;
  studioControls?: ReactNode;
}

export function ChainStrataBlock({
  block,
  palette,
  density = 'page',
  seamless = false,
  onSelectChain,
  studioControls,
}: ChainStrataBlockProps) {
  const { layers, others, story, variant } = block;

  if (variant === 'story' && story) {
    if (seamless) {
      return (
        <div
          className="pb-strata-seamless"
          data-block-type="chain-strata"
          data-block-id={block.id}
          data-studio-block={studioControls ? 'true' : undefined}
        >
          <StoryLayers
            story={story}
            card={palette}
            entering={false}
            ariaLabel={block.title ?? 'Wallet history by year'}
          />
          {studioControls}
        </div>
      );
    }

    return (
      <BlockFrame
        density={density}
        title={block.title ?? 'Wallet History'}
        meta={`On-chain since ${formatDay(story.since)}`}
        ariaLabel={block.title ?? 'Wallet history by year'}
        blockType="chain-strata"
        blockId={block.id}
        studioControls={studioControls}
      >
        <div className="pb-mid-strata">
          <StoryLayers
            story={story}
            card={palette}
            entering={false}
            ariaLabel={block.title ?? 'Wallet history by year'}
          />
        </div>
      </BlockFrame>
    );
  }

  if (layers.length === 0 && !others) {
    return (
      <BlockFrame
        density={density}
        title={block.title ?? 'Chain Allocation'}
        ariaLabel={block.title ?? 'Chain Allocation'}
        blockType="chain-strata"
        blockId={block.id}
        studioControls={studioControls}
      >
        <p className="pb-empty">No positive chain balances found.</p>
      </BlockFrame>
    );
  }

  if (variant === 'bar') {
    const ordered = [...layers].reverse().map((c) => ({
      id: c.id,
      name: c.name,
      valueUsd: c.value,
      sharePct: c.share,
      logoUrl: c.logoUrl,
    }));

    return (
      <BlockFrame
        density={density}
        title={block.title ?? 'Chain Allocation'}
        subtotal={formatMoney(block.totalUsd)}
        meta={countChains(block.chains.length)}
        ariaLabel={block.title ?? 'Chain Allocation'}
        blockType="chain-strata"
        blockId={block.id}
        studioControls={studioControls}
      >
        <ChainStrataBar
          chains={ordered}
          others={others}
          density={density}
          palette={palette}
          onSelectChain={onSelectChain}
        />
      </BlockFrame>
    );
  }

  // Default variant="layers": reuse host <Layers /> directly (non-button <div> when onSelectChain is omitted).
  if (seamless) {
    return (
      <div
        className="pb-strata-seamless"
        data-block-type="chain-strata"
        data-block-id={block.id}
        data-studio-block={studioControls ? 'true' : undefined}
      >
        <Layers
          layers={layers}
          others={others}
          card={palette}
          entering={false}
          onSelect={onSelectChain}
          ariaLabel={block.title ?? 'Portfolio by chain'}
        />
        {studioControls}
      </div>
    );
  }

  return (
    <BlockFrame
      density={density}
      title={block.title ?? 'Chain Allocation'}
      subtotal={formatMoney(block.totalUsd)}
      meta={countChains(block.chains.length)}
      ariaLabel={block.title ?? 'Portfolio by chain'}
      blockType="chain-strata"
      blockId={block.id}
      studioControls={studioControls}
    >
      <div className="pb-mid-strata">
        <Layers
          layers={layers}
          others={others}
          card={palette}
          entering={false}
          onSelect={onSelectChain}
          ariaLabel={block.title ?? 'Portfolio by chain'}
        />
      </div>
    </BlockFrame>
  );
}
