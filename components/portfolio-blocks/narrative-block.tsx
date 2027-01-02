'use client';

import type { ReactNode } from 'react';
import { SafeMarkdown } from '@/components/agent/markdown';
import { BlockFrame, type BlockDensity } from './primitives';

export interface NarrativeBlockProps {
  id?: string;
  title?: string;
  tone?: 'editorial' | 'callout';
  markdown: string;
  density?: BlockDensity;
  studioControls?: ReactNode;
}

export function NarrativeBlock({
  id,
  title,
  tone = 'editorial',
  markdown,
  density = 'page',
  studioControls,
}: NarrativeBlockProps) {
  return (
    <BlockFrame
      density={density}
      title={title ?? 'Notes'}
      ariaLabel={title ?? 'Notes'}
      blockType="narrative"
      blockId={id}
      studioControls={studioControls}
    >
      <div className={tone === 'callout' ? 'pb-narrative pb-narrative-callout' : 'pb-narrative'}>
        <SafeMarkdown content={markdown} />
      </div>
    </BlockFrame>
  );
}
