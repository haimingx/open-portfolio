'use client';

import type { ReactNode } from 'react';
import type { ResolvedPageBlock, ResolvedPortfolioPageData } from '@/lib/portfolio-pages/resolve';
import type { PagePalette, PageSpecV1 } from '@/lib/portfolio-pages/spec';
import { ChainStrataBlock } from './chain-strata-block';
import { DefiRiskBlock } from './defi-risk-block';
import { HoldingsTableBlock } from './holdings-table-block';
import { KpiStripBlock } from './kpi-strip-block';
import { NarrativeBlock } from './narrative-block';
import { PageMasthead } from './page-masthead';
import { TrendChartBlock } from './trend-chart-block';
import { WalletCompareBlock } from './wallet-compare-block';

export interface PortfolioPageRendererProps {
  spec: PageSpecV1;
  data: ResolvedPortfolioPageData;
  mode?: 'public' | 'studio';
  onMoveBlock?: (blockId: string, direction: 'up' | 'down') => void;
  onRemoveBlock?: (blockId: string) => void;
  onAskBlock?: (blockId: string) => void;
}

function StudioBlockControls({
  blockId,
  index,
  total,
  onMoveBlock,
  onRemoveBlock,
  onAskBlock,
}: {
  blockId: string;
  index: number;
  total: number;
  onMoveBlock?: (blockId: string, direction: 'up' | 'down') => void;
  onRemoveBlock?: (blockId: string) => void;
  onAskBlock?: (blockId: string) => void;
}) {
  if (!onMoveBlock && !onRemoveBlock && !onAskBlock) return null;

  return (
    <div
      className="pb-studio-controls"
      role="toolbar"
      aria-label="Block controls"
      data-testid={`studio-block-controls-${blockId}`}
    >
      {onMoveBlock && (
        <>
          <button
            type="button"
            className="pb-studio-btn"
            aria-label="Move block up"
            title="Move up"
            disabled={index === 0}
            onClick={() => onMoveBlock(blockId, 'up')}
          >
            ↑
          </button>
          <button
            type="button"
            className="pb-studio-btn"
            aria-label="Move block down"
            title="Move down"
            disabled={index >= total - 1}
            onClick={() => onMoveBlock(blockId, 'down')}
          >
            ↓
          </button>
        </>
      )}
      {onAskBlock && (
        <button
          type="button"
          className="pb-studio-btn"
          aria-label="Ask AI about this block"
          onClick={() => onAskBlock(blockId)}
        >
          Ask AI
        </button>
      )}
      {onRemoveBlock && (
        <button
          type="button"
          className="pb-studio-btn pb-studio-btn-danger"
          aria-label="Remove block"
          disabled={total <= 1}
          onClick={() => onRemoveBlock(blockId)}
        >
          Remove
        </button>
      )}
    </div>
  );
}

function renderBlock(
  block: ResolvedPageBlock,
  palette: PagePalette,
  mode: 'public' | 'studio',
  studioControls: ReactNode,
  seamless = false,
): ReactNode {
  switch (block.type) {
    case 'kpi-strip':
      return (
        <KpiStripBlock
          key={block.id}
          id={block.id}
          title={block.title}
          items={block.items}
          density="page"
          studioControls={studioControls}
        />
      );
    case 'chain-strata':
      return (
        <ChainStrataBlock
          key={block.id}
          block={block}
          palette={palette}
          density="page"
          seamless={seamless}
          studioControls={studioControls}
        />
      );
    case 'trend-chart': {
      const validPoints = block.points
        .filter((p): p is { time: string; value: number } => p.value !== null && Number.isFinite(p.value))
        .map((p) => ({ time: p.time, value: p.value }));
      return (
        <TrendChartBlock
          key={block.id}
          id={block.id}
          title={block.title}
          density="page"
          points={validPoints}
          startTime={block.summary?.startTime}
          endTime={block.summary?.endTime}
          startUsd={block.summary?.startUsd}
          endUsd={block.summary?.endUsd}
          deltaUsd={block.summary?.deltaUsd}
          deltaPct={block.summary?.deltaPct}
          highUsd={block.summary?.high.valueUsd}
          lowUsd={block.summary?.low.valueUsd}
          maxDrawdownPct={block.summary?.maxDrawdownPct}
          studioControls={studioControls}
        />
      );
    }
    case 'holdings-table':
      return (
        <HoldingsTableBlock
          key={block.id}
          id={block.id}
          title={block.title}
          density="page"
          filter={block.filter}
          chainFilter={block.chainFilter}
          chainDisplayName={block.chainDisplayName}
          totalMatchedCount={block.totalMatchedCount}
          tokens={block.tokens}
          positions={block.positions}
          chainNames={block.chainNames}
          studioControls={studioControls}
        />
      );
    case 'defi-risk':
      return (
        <DefiRiskBlock
          key={block.id}
          id={block.id}
          title={block.title}
          density="page"
          totalDebtUsd={block.totalDebtUsd}
          largestHolding={block.largestHolding}
          largestChain={block.largestChain}
          criticalCount={block.criticalCount}
          lowHealthCount={block.lowHealthCount}
          unpricedCount={block.unpricedCount}
          zeroPriceCount={block.zeroPriceCount}
          debtPositions={block.debtPositions}
          showHealthySummary={block.showHealthySummary}
          studioControls={studioControls}
        />
      );
    case 'wallet-compare':
      return (
        <WalletCompareBlock
          key={block.id}
          id={block.id}
          title={block.title}
          density="page"
          mode={mode}
          first={block.first}
          second={block.second}
          verdict={block.verdict}
          sharedChains={block.sharedChains}
          sharedTokens={block.sharedTokens}
          studioControls={studioControls}
        />
      );
    case 'narrative':
      return (
        <NarrativeBlock
          key={block.id}
          id={block.id}
          title={block.title}
          tone={block.tone}
          markdown={block.markdown}
          density="page"
          studioControls={studioControls}
        />
      );
  }
}

/**
 * Unified custom portfolio page renderer for both public `/p/[slug]` SSR routes (`mode="public"`)
 * and Split-Canvas Studio WYSIWYG previews (`mode="studio"`).
 */
export function PortfolioPageRenderer({
  spec,
  data,
  mode = 'public',
  onMoveBlock,
  onRemoveBlock,
  onAskBlock,
}: PortfolioPageRendererProps) {
  const palette = spec.theme.palette;
  const totalBlocks = data.blocks.length;

  // When a full-bleed chain-strata block opens a single/multi-wallet page, attach it seamlessly inside .stage
  // right beneath .lead so Fade/Blend/Vivid/Soft backgrounds flow edge-to-edge identically to /[address].
  const firstBlock = data.blocks[0];
  const hasSeamlessFirstStrata =
    data.masthead.mode !== 'compare' &&
    firstBlock?.type === 'chain-strata' &&
    (firstBlock.variant === 'layers' || firstBlock.variant === 'story');

  const sheetBlocks = hasSeamlessFirstStrata ? data.blocks.slice(1) : data.blocks;

  const controlsFor = (blockId: string, index: number) =>
    mode === 'studio' ? (
      <StudioBlockControls
        blockId={blockId}
        index={index}
        total={totalBlocks}
        onMoveBlock={onMoveBlock}
        onRemoveBlock={onRemoveBlock}
        onAskBlock={onAskBlock}
      />
    ) : null;

  const SheetTag = mode === 'public' ? 'main' : 'div';

  return (
    <div className="pb-page-root" data-render-mode={mode}>
      <div className="stage">
        <PageMasthead masthead={data.masthead} mode={mode} />
        {hasSeamlessFirstStrata &&
          firstBlock &&
          renderBlock(firstBlock, palette, mode, controlsFor(firstBlock.id, 0), true)}
      </div>

      {sheetBlocks.length > 0 && (
        <SheetTag className="sheet pb-sheet">
          {sheetBlocks.map((block, offset) => {
            const index = hasSeamlessFirstStrata ? offset + 1 : offset;
            return renderBlock(block, palette, mode, controlsFor(block.id, index), false);
          })}
        </SheetTag>
      )}
    </div>
  );
}
