'use client';

import type { ReactNode } from 'react';
import { CloseIcon, SparklesIcon } from '@/components/icons';
import { BLOCK_META } from '@/lib/portfolio-pages/block-meta';
import type { PagePalette } from '@/lib/portfolio-pages/constants';
import type {
  ResolvedPageBlock,
  ResolvedPortfolioPageData,
} from '@/lib/portfolio-pages/resolved-types';
import type { PageSpecV1 } from '@/lib/portfolio-pages/spec';
import { ActivityFeedBlock } from './activity-feed-block';
import { AllocationBreakdownBlock } from './allocation-breakdown-block';
import { ChainStrataBlock } from './chain-strata-block';
import { DefiRiskBlock } from './defi-risk-block';
import { HoldingsTableBlock } from './holdings-table-block';
import { KpiStripBlock } from './kpi-strip-block';
import { MarketBenchmarkBlock } from './market-benchmark-block';
import { NarrativeBlock } from './narrative-block';
import { PageMasthead } from './page-masthead';
import { BlockFrame } from './primitives';
import { TokenChartBlock } from './token-chart-block';
import { TrendChartBlock } from './trend-chart-block';
import { WalletCompareBlock } from './wallet-compare-block';
import { WatchlistRulesBlock } from './watchlist-rules-block';

function MoveUpIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 12.5V3.5M4.5 7 8 3.5 11.5 7" />
    </svg>
  );
}

function MoveDownIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 3.5v9M4.5 9 8 12.5 11.5 9" />
    </svg>
  );
}

export interface PortfolioPageRendererProps {
  spec: PageSpecV1;
  data: ResolvedPortfolioPageData;
  mode?: 'public' | 'studio';
  slug?: string;
  onMoveBlock?: (blockId: string, direction: 'up' | 'down') => void;
  onRemoveBlock?: (blockId: string) => void;
  onAskBlock?: (blockId: string, blockTitle?: string) => void;
}

function StudioBlockControls({
  blockId,
  blockTitle,
  index,
  total,
  onMoveBlock,
  onRemoveBlock,
  onAskBlock,
}: {
  blockId: string;
  blockTitle?: string;
  index: number;
  total: number;
  onMoveBlock?: (blockId: string, direction: 'up' | 'down') => void;
  onRemoveBlock?: (blockId: string) => void;
  onAskBlock?: (blockId: string, blockTitle?: string) => void;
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
            className="pb-studio-btn pb-studio-btn-icon"
            aria-label="Move block up"
            title="Move up"
            disabled={index === 0}
            onClick={() => onMoveBlock(blockId, 'up')}
          >
            <MoveUpIcon />
          </button>
          <button
            type="button"
            className="pb-studio-btn pb-studio-btn-icon"
            aria-label="Move block down"
            title="Move down"
            disabled={index >= total - 1}
            onClick={() => onMoveBlock(blockId, 'down')}
          >
            <MoveDownIcon />
          </button>
        </>
      )}
      {onAskBlock && (
        <button
          type="button"
          className="pb-studio-btn pb-studio-btn-ask"
          aria-label="Ask AI about this block"
          onClick={() => onAskBlock(blockId, blockTitle)}
        >
          <SparklesIcon size={12} />
          <span>Ask AI</span>
        </button>
      )}
      {onRemoveBlock && (
        <button
          type="button"
          className="pb-studio-btn pb-studio-btn-icon pb-studio-btn-danger"
          aria-label="Remove block"
          title="Remove block"
          disabled={total <= 1}
          onClick={() => onRemoveBlock(blockId)}
        >
          <CloseIcon size={12} />
        </button>
      )}
    </div>
  );
}

interface BenchmarkPivotContext {
  pivotSlug?: string;
  activeToken?: string | null;
  preserveAddresses?: readonly string[];
  preserveVs?: string | null;
}

interface BlockRenderContext {
  palette: PagePalette;
  mode: 'public' | 'studio';
  studioControls: ReactNode;
  seamless: boolean;
  layout: 'rail' | 'compact';
  showAuthorNote: boolean;
  benchmarkPivot?: BenchmarkPivotContext;
}

function isHalfSpanPairable(block: ResolvedPageBlock): boolean {
  if (!('span' in block) || block.span !== 'half') return false;
  if (block.type === 'template-placeholder') {
    return BLOCK_META[block.originalType].supportsHalfSpan;
  }
  if (!BLOCK_META[block.type].supportsHalfSpan) return false;
  // Strata display spans full width visually so horizontal layers stay spacious.
  if (block.type === 'allocation-breakdown' && block.display === 'strata') return false;
  return true;
}

type BlockRendererMap = {
  [K in ResolvedPageBlock['type']]: (
    block: Extract<ResolvedPageBlock, { type: K }>,
    ctx: BlockRenderContext,
  ) => ReactNode;
};

const BLOCK_RENDERERS: BlockRendererMap = {
  'kpi-strip': (block, ctx) => (
    <KpiStripBlock
      key={block.id}
      id={block.id}
      title={block.title}
      items={block.items}
      density="page"
      layout={ctx.layout}
      studioControls={ctx.studioControls}
    />
  ),
  'chain-strata': (block, ctx) => (
    <ChainStrataBlock
      key={block.id}
      block={block}
      palette={ctx.palette}
      density="page"
      seamless={ctx.seamless}
      studioControls={ctx.studioControls}
    />
  ),
  'trend-chart': (block, ctx) => {
    const validPoints = block.points
      .filter((p): p is { time: string; value: number } => p.value !== null && Number.isFinite(p.value))
      .map((p) => ({ time: p.time, value: p.value }));
    return (
      <TrendChartBlock
        key={block.id}
        id={block.id}
        title={block.title}
        density="page"
        layout={ctx.layout}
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
        studioControls={ctx.studioControls}
      />
    );
  },
  'holdings-table': (block, ctx) => (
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
      studioControls={ctx.studioControls}
    />
  ),
  'defi-risk': (block, ctx) => (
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
      studioControls={ctx.studioControls}
    />
  ),
  'wallet-compare': (block, ctx) => (
    <WalletCompareBlock
      key={block.id}
      id={block.id}
      title={block.title}
      density="page"
      mode={ctx.mode}
      first={block.first}
      second={block.second}
      verdict={block.verdict}
      sharedChains={block.sharedChains}
      sharedTokens={block.sharedTokens}
      studioControls={ctx.studioControls}
    />
  ),
  narrative: (block, ctx) => (
    <NarrativeBlock
      key={block.id}
      id={block.id}
      title={block.title}
      tone={block.tone}
      markdown={block.markdown}
      showAuthorNote={ctx.showAuthorNote}
      density="page"
      layout={ctx.layout}
      studioControls={ctx.studioControls}
    />
  ),
  'allocation-breakdown': (block, ctx) => (
    <AllocationBreakdownBlock
      key={block.id}
      block={block}
      palette={ctx.palette}
      density="page"
      layout={ctx.layout}
      studioControls={ctx.studioControls}
    />
  ),
  'watchlist-rules': (block, ctx) => (
    <WatchlistRulesBlock
      key={block.id}
      block={block}
      density="page"
      layout={ctx.layout}
      studioControls={ctx.studioControls}
    />
  ),
  'activity-feed': (block, ctx) => (
    <ActivityFeedBlock
      key={block.id}
      id={block.id}
      title={block.title}
      density="page"
      layout={ctx.layout}
      chains={block.chains}
      chain={block.chainFilter}
      chainLogos={block.chainLogos}
      direction={block.direction}
      filteredNoiseCount={block.filteredNoiseCount}
      error={block.error}
      transfers={block.transfers}
      studioControls={ctx.studioControls}
    />
  ),
  'market-benchmark': (block, ctx) => (
    <MarketBenchmarkBlock
      key={block.id}
      block={block}
      density="page"
      layout={ctx.layout}
      pivotSlug={ctx.benchmarkPivot?.pivotSlug}
      activeToken={ctx.benchmarkPivot?.activeToken}
      preserveAddresses={ctx.benchmarkPivot?.preserveAddresses}
      preserveVs={ctx.benchmarkPivot?.preserveVs}
      studioControls={ctx.studioControls}
    />
  ),
  'token-chart': (block, ctx) => (
    <TokenChartBlock
      key={block.id}
      block={block}
      density="page"
      layout={ctx.layout}
      studioControls={ctx.studioControls}
    />
  ),
  'template-placeholder': (block, ctx) => (
    <BlockFrame
      key={block.id}
      density="page"
      layout={ctx.layout}
      title={block.title ?? 'Live Block'}
      meta={<span className="pb-placeholder-tag">Awaiting address</span>}
      ariaLabel={block.title ?? 'Live Block'}
      blockType={block.originalType}
      blockId={block.id}
      studioControls={ctx.studioControls}
    >
      <div className="pb-template-placeholder" data-testid="pb-template-placeholder">
        <p className="pb-template-placeholder-text">{block.description}</p>
      </div>
    </BlockFrame>
  ),
};

function renderBlock(block: ResolvedPageBlock, ctx: BlockRenderContext): ReactNode {
  const renderer = BLOCK_RENDERERS[block.type] as (
    b: ResolvedPageBlock,
    c: BlockRenderContext,
  ) => ReactNode;
  return renderer(block, ctx);
}

/**
 * Unified custom portfolio folio renderer for both public `/folio/[slug]` SSR routes (`mode="public"`)
 * and Folio editor WYSIWYG previews (`mode="studio"`).
 */
export function PortfolioPageRenderer({
  spec,
  data,
  mode = 'public',
  slug,
  onMoveBlock,
  onRemoveBlock,
  onAskBlock,
}: PortfolioPageRendererProps) {
  const palette = spec.theme.palette;
  const totalBlocks = data.blocks.length;
  const showAuthorNote = data.masthead.isLensOverridden;
  const benchmarkPivot: BenchmarkPivotContext | undefined =
    mode === 'public' && slug && data.masthead.hasTokenBlocks
      ? {
          pivotSlug: slug,
          activeToken:
            data.masthead.primaryToken?.symbol ??
            data.masthead.activeTokens[0] ??
            null,
          preserveAddresses: data.masthead.isAddressOverridden
            ? data.masthead.activeAddresses
            : undefined,
          preserveVs:
            data.masthead.isAddressOverridden &&
            data.masthead.mode === 'compare' &&
            data.masthead.activeAddresses.length >= 2
              ? data.masthead.activeAddresses[1]
              : null,
        }
      : data.masthead.primaryToken?.symbol
        ? { activeToken: data.masthead.primaryToken.symbol }
        : undefined;

  // When a full-bleed chain-strata block opens a single/multi-wallet page (non-minimal hero),
  // attach it flush inside .stage directly beneath .lead so Fade/Blend/Vivid/Soft flow edge-to-edge identically to /[address].
  const firstBlock = data.blocks[0];
  const hasSeamlessFirstStrata =
    data.masthead.displayMode === 'wallet' &&
    data.masthead.mode !== 'minimal' &&
    firstBlock?.type === 'chain-strata' &&
    (firstBlock.variant === 'layers' || firstBlock.variant === 'story');

  const sheetBlocks = hasSeamlessFirstStrata ? data.blocks.slice(1) : data.blocks;

  const controlsFor = (blockId: string, index: number, blockTitle?: string) =>
    mode === 'studio' ? (
      <StudioBlockControls
        blockId={blockId}
        blockTitle={blockTitle}
        index={index}
        total={totalBlocks}
        onMoveBlock={onMoveBlock}
        onRemoveBlock={onRemoveBlock}
        onAskBlock={onAskBlock}
      />
    ) : null;

  const ctxFor = (
    block: ResolvedPageBlock,
    index: number,
    options: { seamless?: boolean; layout?: 'rail' | 'compact' } = {},
  ): BlockRenderContext => ({
    palette,
    mode,
    studioControls: controlsFor(block.id, index, block.title),
    seamless: Boolean(options.seamless),
    layout: options.layout ?? 'rail',
    showAuthorNote,
    benchmarkPivot,
  });

  const SheetTag = mode === 'public' ? 'main' : 'div';

  return (
    <div className="pb-page-root" data-render-mode={mode}>
      <div className="stage">
        <PageMasthead masthead={data.masthead} mode={mode} slug={slug} />
        {hasSeamlessFirstStrata &&
          firstBlock &&
          renderBlock(firstBlock, ctxFor(firstBlock, 0, { seamless: true, layout: 'rail' }))}
      </div>

      {sheetBlocks.length > 0 && (
        <SheetTag className="sheet pb-sheet">
          {(() => {
            const nodes: ReactNode[] = [];
            for (let i = 0; i < sheetBlocks.length; i += 1) {
              const current = sheetBlocks[i];
              const next = sheetBlocks[i + 1];
              const currentIndex = hasSeamlessFirstStrata ? i + 1 : i;

              if (next && isHalfSpanPairable(current) && isHalfSpanPairable(next)) {
                const nextIndex = currentIndex + 1;
                nodes.push(
                  <div
                    key={`pair-${current.id}-${next.id}`}
                    className="pb-pair-row"
                    data-testid="pb-pair-row"
                  >
                    {renderBlock(current, ctxFor(current, currentIndex, { layout: 'compact' }))}
                    {renderBlock(next, ctxFor(next, nextIndex, { layout: 'compact' }))}
                  </div>,
                );
                i += 1;
              } else {
                nodes.push(renderBlock(current, ctxFor(current, currentIndex, { layout: 'rail' })));
              }
            }
            return nodes;
          })()}
        </SheetTag>
      )}
    </div>
  );
}
