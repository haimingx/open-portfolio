'use client';

import type { ReactNode } from 'react';
import type { ResolvedKpiItem } from '@/lib/portfolio-pages/resolve';
import { BlockFrame, type BlockDensity } from './primitives';

export interface KpiStripBlockProps {
  id?: string;
  title?: string;
  items: readonly ResolvedKpiItem[];
  density?: BlockDensity;
  studioControls?: ReactNode;
}

export function KpiStripBlock({
  id,
  title,
  items,
  density = 'page',
  studioControls,
}: KpiStripBlockProps) {
  return (
    <BlockFrame
      density={density}
      title={title ?? 'Key Metrics'}
      ariaLabel={title ?? 'Key Metrics'}
      blockType="kpi-strip"
      blockId={id}
      studioControls={studioControls}
    >
      <div className="pb-kpi-strip" data-count={items.length}>
        {items.map((item) => (
          <div key={item.metric} className="pb-kpi-cell">
            <span className="pb-kpi-label">{item.label}</span>
            <span
              className={`pb-kpi-value num${item.tone && item.tone !== 'default' ? ` tone-${item.tone}` : ''}`}
            >
              {item.formatted}
            </span>
            {item.sublabel && <span className="pb-kpi-sub">{item.sublabel}</span>}
          </div>
        ))}
      </div>
    </BlockFrame>
  );
}
