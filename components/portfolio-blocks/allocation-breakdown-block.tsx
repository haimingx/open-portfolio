'use client';

import type { ReactNode } from 'react';
import { ChainLogo, TokenLogo } from '@/components/logo';
import { formatMoney } from '@/lib/format';
import type { PagePalette } from '@/lib/portfolio-pages/constants';
import type {
  ResolvedAllocationBreakdownBlock,
  ResolvedAllocationItem,
} from '@/lib/portfolio-pages/resolved-types';
import { ChainStrataBar } from './chain-strata-block';
import {
  AssetBadge,
  BlockFrame,
  STRATA_STEPS,
  type BlockDensity,
} from './primitives';

// Progressive Strata steps keeping strong contrast on both Light (#FFF) and Dark (#0E1412) across all 4 palettes.
function allocationBarStep(idx: number, count: number, isOther?: boolean): number {
  if (isOther) return 7;
  if (count <= 1) return STRATA_STEPS[0];
  const spread = Math.min(STRATA_STEPS.length - 1, Math.max(count - 1, 1));
  const pos = Math.round((idx / Math.max(count - 1, 1)) * Math.min(spread, 4));
  return STRATA_STEPS[pos];
}

function AllocationRowIcon({
  groupBy,
  item,
  step,
}: {
  groupBy: ResolvedAllocationBreakdownBlock['groupBy'];
  item: ResolvedAllocationItem;
  step: number;
}) {
  if (!item.isOther && groupBy === 'chain') {
    return <ChainLogo src={item.logoUrl ?? null} name={item.label} chainId={item.id} size={18} />;
  }
  if (!item.isOther && groupBy === 'asset') {
    return <TokenLogo src={item.logoUrl ?? null} symbol={item.label} size={18} />;
  }
  if (!item.isOther && item.logoUrl) {
    return <AssetBadge logoUrl={item.logoUrl} label={item.label} size={18} />;
  }
  return (
    <span
      className="pb-alloc-swatch"
      style={{ background: `var(--l${step})` }}
      aria-hidden="true"
    />
  );
}

const GROUP_BY_TITLES: Record<ResolvedAllocationBreakdownBlock['groupBy'], string> = {
  chain: 'Chain Allocation',
  asset: 'Asset Breakdown',
  category: 'Category Allocation',
  protocol: 'Protocol Breakdown',
  wallet: 'Wallet Allocation',
};

const GROUP_BY_COL_HEADER: Record<ResolvedAllocationBreakdownBlock['groupBy'], string> = {
  chain: 'Chain',
  asset: 'Asset',
  category: 'Category',
  protocol: 'Protocol',
  wallet: 'Wallet',
};

export interface AllocationBreakdownBlockProps {
  block: ResolvedAllocationBreakdownBlock;
  palette: PagePalette;
  density?: BlockDensity;
  layout?: 'rail' | 'compact';
  studioControls?: ReactNode;
}

export function AllocationBreakdownBlock({
  block,
  palette,
  density = 'page',
  layout = 'rail',
  studioControls,
}: AllocationBreakdownBlockProps) {
  const title = block.title ?? GROUP_BY_TITLES[block.groupBy];
  const metaParts: string[] = [];
  if (layout === 'compact' && block.totalUsd > 0) {
    metaParts.push(formatMoney(block.totalUsd));
  }
  if (block.kind === 'tokens') metaParts.push('Tokens only');
  else if (block.kind === 'positions') metaParts.push('DeFi positions');
  if (block.chainFilter) metaParts.push(block.chainFilter.toUpperCase());
  metaParts.push(`${block.items.length} ${block.items.length === 1 ? 'slice' : 'slices'}`);

  return (
    <BlockFrame
      density={density}
      layout={layout}
      title={title}
      subtotal={layout === 'rail' && block.totalUsd > 0 ? formatMoney(block.totalUsd) : undefined}
      meta={metaParts.join(' · ')}
      ariaLabel={title}
      blockType="allocation-breakdown"
      blockId={block.id}
      studioControls={studioControls}
    >
      {block.items.length === 0 ? (
        <p className="pb-empty">No holdings match this breakdown.</p>
      ) : block.display === 'strata' ? (
        <ChainStrataBar
          chains={block.items.map((item) => ({
            id: item.id,
            name: item.label,
            valueUsd: item.valueUsd,
            sharePct: item.sharePct,
            logoUrl: item.logoUrl ?? null,
          }))}
          palette={palette}
          density="page"
        />
      ) : block.display === 'list' ? (
        <table className="pb-table pb-alloc-list num">
          <thead>
            <tr>
              <th>{GROUP_BY_COL_HEADER[block.groupBy]}</th>
              <th className="pb-col-secondary">Items</th>
              <th>Value</th>
              <th>Share</th>
            </tr>
          </thead>
          <tbody>
            {block.items.map((item, idx) => {
              const step = allocationBarStep(idx, block.items.length, item.isOther);
              return (
                <tr key={item.id}>
                  <td>
                    <span className="pb-alloc-name">
                      <AllocationRowIcon groupBy={block.groupBy} item={item} step={step} />
                      <span className="pb-alloc-label">{item.label}</span>
                    </span>
                  </td>
                  <td className="pb-col-secondary agent-card-muted">{item.itemCount}</td>
                  <td>{formatMoney(item.valueUsd)}</td>
                  <td className="agent-card-muted">{item.sharePct.toFixed(1)}%</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <div className="pb-alloc-bars num" data-testid={`allocation-bars-${block.id}`}>
          {block.items.map((item, idx) => {
            const step = allocationBarStep(idx, block.items.length, item.isOther);
            const clampedShare = Number.isFinite(item.sharePct)
              ? Math.max(0, Math.min(100, item.sharePct))
              : 0;
            return (
              <div key={item.id} className="pb-alloc-bar-row" data-strata-step={step}>
                <div className="pb-alloc-bar-head">
                  <span className="pb-alloc-name">
                    <AllocationRowIcon groupBy={block.groupBy} item={item} step={step} />
                    <span className="pb-alloc-label">{item.label}</span>
                    {!item.isOther && item.itemCount > 1 && (
                      <span className="pb-alloc-count">({item.itemCount})</span>
                    )}
                  </span>
                  <span className="pb-alloc-figures">
                    <span className="pb-alloc-usd">{formatMoney(item.valueUsd)}</span>
                    <span className="pb-alloc-share">{item.sharePct.toFixed(1)}%</span>
                  </span>
                </div>
                <div className="pb-alloc-track" aria-hidden="true">
                  <span
                    className="pb-alloc-fill"
                    data-share-pct={clampedShare.toFixed(1)}
                    style={{
                      width: `${clampedShare.toFixed(1)}%`,
                      minWidth: clampedShare > 0 ? '3px' : undefined,
                      background: `var(--l${step})`,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </BlockFrame>
  );
}
