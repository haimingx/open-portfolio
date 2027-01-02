'use client';

import type { ReactNode } from 'react';
import { SafeMarkdown } from '@/components/agent/markdown';
import { BlockFrame, type BlockDensity } from './primitives';

export interface NarrativeBlockProps {
  id?: string;
  title?: string;
  tone?: 'editorial' | 'callout';
  markdown: string;
  showAuthorNote?: boolean;
  density?: BlockDensity;
  layout?: 'rail' | 'compact';
  studioControls?: ReactNode;
}

export function NarrativeBlock({
  id,
  title,
  tone = 'editorial',
  markdown,
  showAuthorNote = false,
  density = 'page',
  layout = 'rail',
  studioControls,
}: NarrativeBlockProps) {
  const authorNoteMeta = showAuthorNote ? (
    <span className="pb-author-note" data-testid="pb-author-note">
      Author note
    </span>
  ) : undefined;

  return (
    <BlockFrame
      density={density}
      layout={layout}
      title={title ?? 'Notes'}
      meta={authorNoteMeta}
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
