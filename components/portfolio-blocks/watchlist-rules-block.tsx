'use client';

import type { ReactNode } from 'react';
import type {
  ResolvedWatchlistRule,
  ResolvedWatchlistRulesBlock,
} from '@/lib/portfolio-pages/resolved-types';
import { BlockFrame, type BlockDensity } from './primitives';

function RuleStatusMark({ status }: { status: ResolvedWatchlistRule['status'] }) {
  switch (status) {
    case 'pass':
      return (
        <span className="pb-rule-mark pb-rule-mark-pass" aria-label="Passing" title="Passing">
          <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2.2 6.3 4.8 8.9 9.8 3.2" />
          </svg>
        </span>
      );
    case 'warn':
      return (
        <span className="pb-rule-mark pb-rule-mark-warn" aria-label="Warning" title="Warning">
          <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <path d="M6 2.4v4.3" />
            <circle cx="6" cy="9.4" r="0.85" fill="currentColor" stroke="none" />
          </svg>
        </span>
      );
    case 'critical':
      return (
        <span className="pb-rule-mark pb-rule-mark-critical" aria-label="Alert" title="Critical alert">
          <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
            <path d="M6 2.3v4.4" />
            <circle cx="6" cy="9.4" r="0.9" fill="currentColor" stroke="none" />
          </svg>
        </span>
      );
    case 'na':
    default:
      return (
        <span className="pb-rule-mark pb-rule-mark-na" aria-label="Not applicable" title="Not applicable">
          <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            <path d="M3 6h6" />
          </svg>
        </span>
      );
  }
}

export interface WatchlistRulesBlockProps {
  block: ResolvedWatchlistRulesBlock;
  density?: BlockDensity;
  layout?: 'rail' | 'compact';
  studioControls?: ReactNode;
}

export function WatchlistRulesBlock({
  block,
  density = 'page',
  layout = 'rail',
  studioControls,
}: WatchlistRulesBlockProps) {
  const title = block.title ?? 'Watchlist Rules';
  const total = block.rules.length;
  const meta =
    block.alertCount > 0
      ? `${block.alertCount} ${block.alertCount === 1 ? 'alert' : 'alerts'} · ${block.passCount}/${total} passing`
      : block.passCount === total && total > 0
        ? `All ${total} passing`
        : `${block.passCount}/${total} passing`;

  return (
    <BlockFrame
      density={density}
      layout={layout}
      title={title}
      meta={meta}
      ariaLabel={title}
      blockType="watchlist-rules"
      blockId={block.id}
      studioControls={studioControls}
    >
      <div className="pb-rule-list num" data-testid={`watchlist-rules-${block.id}`}>
        {block.rules.map((rule) => (
          <div key={rule.id} className="pb-rule-row" data-rule-status={rule.status}>
            <div className="pb-rule-main">
              <RuleStatusMark status={rule.status} />
              <div className="pb-rule-text">
                <span className="pb-rule-label">{rule.label}</span>
                {rule.scopeSummary && (
                  <span className="pb-rule-scope">{rule.scopeSummary}</span>
                )}
              </div>
            </div>
            <div className="pb-rule-metrics">
              <span className={`pb-rule-actual pb-rule-actual-${rule.status}`}>
                {rule.actualDisplay}
              </span>
              <span className="pb-rule-target" title={`Target ${rule.targetDisplay}`}>
                {rule.targetDisplay}
              </span>
            </div>
          </div>
        ))}
      </div>
    </BlockFrame>
  );
}
