'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckIcon, ChevronDownIcon, CopyIcon, ExternalArrowIcon } from '@/components/icons';
import type { InlinePreviewEntry, PageStudioPageSummary } from '@/components/agent/use-page-studio';
import { CARD_DESIGNS } from '@/lib/card';
import { copyText } from '@/lib/copy-text';
import type { AgentCardPart } from '@/lib/agent-core/client';
import { isPagePalette, pageSwatchBackground, scopedPageStyleCss } from '@/lib/portfolio-pages/theme';
import { useCopied } from '@/lib/use-copied';
import { PortfolioPageRenderer } from './page-renderer';
import { BusyButtonLabel, FolioStatus, type FolioStatusValue } from './primitives';

export interface PageDraftCardPayload {
  pageId?: string;
  slug?: string;
  revision?: number;
  visibility?: 'draft' | 'unlisted' | 'public';
  title?: string;
  palette?: string;
  walletCount?: number;
  wallets?: Array<{ id?: string; label?: string; address?: string }>;
  blocks?: Array<{ id?: string; type: string; title?: string }>;
}

const PREVIEW_CANVAS_WIDTH = 960;
const DEFAULT_VIEWPORT_WIDTH = 640;

export interface PageDraftCardProps {
  card: AgentCardPart<PageDraftCardPayload>;
  hydratedPage?: PageStudioPageSummary | null;
  isViewingInStudio?: boolean;
  isHighlighted?: boolean;
  isPreviewOpen?: boolean;
  onTogglePreview?: (pageId: string) => void;
  inlinePreview?: InlinePreviewEntry | null;
  onRetryPreview?: (pageId: string) => void;
  onPublish?: (pageId: string) => void;
  onRestore?: (pageId: string) => void;
}

export function PageDraftCard({
  card,
  hydratedPage,
  isViewingInStudio = false,
  isHighlighted = false,
  isPreviewOpen = false,
  onTogglePreview,
  inlinePreview,
  onRetryPreview,
  onPublish,
  onRestore,
}: PageDraftCardProps) {
  const [copiedLink, markCopiedLink] = useCopied();
  // Callback refs guarantee ResizeObservers attach on the exact mount frame (never stuck at default width or height).
  const [viewportEl, setViewportEl] = useState<HTMLDivElement | null>(null);
  const [scaledEl, setScaledEl] = useState<HTMLDivElement | null>(null);
  const [viewportBox, setViewportBox] = useState<{ width: number; height: number }>({
    width: DEFAULT_VIEWPORT_WIDTH,
    height: 0,
  });
  const [contentHeight, setContentHeight] = useState<number>(0);
  const [scrollTop, setScrollTop] = useState<number>(0);

  const handleViewportRef = useCallback((el: HTMLDivElement | null) => {
    if (el) el.scrollTop = 0;
    setScrollTop(0);
    setViewportEl(el);
  }, []);

  useEffect(() => {
    if (!viewportEl) return;
    const measureViewport = () => {
      const rectWidth = viewportEl.getBoundingClientRect().width;
      const clientW = viewportEl.clientWidth;
      // Exclude classic non-overlay scrollbars while keeping exact float precision on overlay scrollbars.
      const width =
        clientW > 0 && rectWidth - clientW > 1 ? clientW : rectWidth > 0 ? rectWidth : clientW;
      const height = viewportEl.clientHeight;
      if (width > 0) {
        setViewportBox((prev) =>
          prev.width === width && prev.height === height ? prev : { width, height },
        );
      }
    };
    const rafId = window.requestAnimationFrame(measureViewport);
    if (typeof ResizeObserver === 'undefined') {
      return () => window.cancelAnimationFrame(rafId);
    }
    const observer = new ResizeObserver(measureViewport);
    observer.observe(viewportEl);
    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [viewportEl]);

  useEffect(() => {
    if (!scaledEl) return;
    const measureContent = () => {
      const next = Math.max(scaledEl.offsetHeight, scaledEl.scrollHeight);
      if (next > 0) {
        setContentHeight((prev) => (prev === next ? prev : next));
      }
    };
    const rafId = window.requestAnimationFrame(measureContent);
    if (typeof ResizeObserver === 'undefined') {
      return () => window.cancelAnimationFrame(rafId);
    }
    const observer = new ResizeObserver(measureContent);
    observer.observe(scaledEl);
    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [scaledEl]);

  const p = card.payload ?? {};
  const pageId = hydratedPage?.id ?? p.pageId ?? null;
  const slug = hydratedPage?.slug ?? p.slug ?? null;
  const title =
    hydratedPage?.spec.title ?? hydratedPage?.title ?? p.title ?? card.title ?? 'Untitled Folio';
  const visibility = hydratedPage?.visibility ?? p.visibility ?? 'draft';
  const isArchived = Boolean(inlinePreview?.archived);
  const isDeleted = !isArchived && Boolean(hydratedPage?.deletedAt ?? inlinePreview?.page?.deletedAt);
  const isLive = !isDeleted && !isArchived && visibility !== 'draft';
  const rawPalette = hydratedPage?.spec.theme.palette ?? p.palette;
  const palette = isPagePalette(rawPalette) ? rawPalette : 'vivid';
  const walletCount =
    hydratedPage?.spec.wallets.length ??
    hydratedPage?.walletAddresses.length ??
    p.walletCount ??
    p.wallets?.length ??
    0;
  const sectionCount = hydratedPage?.spec.blocks.length ?? p.blocks?.length ?? 0;
  const sectionLabel = `${sectionCount} ${sectionCount === 1 ? 'section' : 'sections'}`;

  const design = CARD_DESIGNS[palette];
  const swatchBg = pageSwatchBackground(design);
  const editHref = slug ? `/folio/${encodeURIComponent(slug)}/edit` : null;
  const publicHref = slug ? `/folio/${encodeURIComponent(slug)}` : null;

  const handleCopyLink = useCallback(async () => {
    if (!publicHref || typeof window === 'undefined') return;
    if (await copyText(`${window.location.origin}${publicHref}`)) {
      markCopiedLink();
    }
  }, [markCopiedLink, publicHref]);

  const previewPage = inlinePreview?.page ?? hydratedPage ?? null;
  const previewData = inlinePreview?.previewData ?? null;
  const previewScopeAttr = pageId ? pageId.replace(/[^a-zA-Z0-9_-]/g, '') : 'inline';
  const previewSelector = `.pb-inline-preview-surface[data-brief-scope="${previewScopeAttr}"]`;
  const previewColorMode = previewPage?.spec.theme.colorMode ?? 'auto';
  const scopedCss =
    isPreviewOpen && previewPage && previewData
      ? scopedPageStyleCss(previewPage.spec.theme.palette, previewColorMode, previewSelector)
      : '';

  const previewScale = Math.min(1.5, Math.max(0.25, viewportBox.width / PREVIEW_CANVAS_WIDTH));
  const fallbackHeight = Math.round(Math.min(480, Math.max(220, viewportBox.width * 0.52)));
  const scaledHeight =
    contentHeight > 0 ? Math.ceil(contentHeight * previewScale) : fallbackHeight;
  const canScrollDown =
    viewportBox.height === 0 ? true : scrollTop + viewportBox.height < scaledHeight - 4;

  useEffect(() => {
    if (!scaledEl) return;
    // Keep miniature preview links/buttons untabbable without `inert`, which can interfere with wheel scrolling.
    const focusables = scaledEl.querySelectorAll<HTMLElement>(
      'a, button, input, select, textarea, [tabindex]',
    );
    focusables.forEach((el) => {
      el.setAttribute('tabindex', '-1');
    });
  }, [scaledEl, previewData, previewPage]);

  const statusValue: FolioStatusValue = isArchived
    ? 'archived'
    : isDeleted
      ? 'removed'
      : isLive
        ? 'live'
        : 'draft';
  const statusNode = <FolioStatus status={statusValue} className="pb-draft-meta-inline" />;

  const actionsNode = (
    <div className="pb-draft-actions">
      {!isArchived && pageId && onTogglePreview && !isViewingInStudio && (
        <button
          type="button"
          className="pb-draft-ghost-btn"
          aria-expanded={isPreviewOpen}
          data-testid="brief-card-preview-toggle"
          onClick={() => onTogglePreview(pageId)}
        >
          <span>{isPreviewOpen ? 'Hide' : 'Preview'}</span>
          <ChevronDownIcon size={11} open={isPreviewOpen} className={isPreviewOpen ? 'pb-chevron pb-chevron-open' : 'pb-chevron'} />
        </button>
      )}
      {isArchived ? null : isDeleted && pageId && onRestore ? (
        <button
          type="button"
          className="pb-draft-open-btn"
          data-testid="folio-card-restore-btn"
          data-busy={inlinePreview?.restoring ? 'true' : undefined}
          aria-busy={Boolean(inlinePreview?.restoring) || undefined}
          disabled={Boolean(inlinePreview?.restoring)}
          onClick={() => onRestore(pageId)}
        >
          <BusyButtonLabel
            busy={Boolean(inlinePreview?.restoring)}
            label="Restore"
            busyLabel="Restoring"
          />
        </button>
      ) : isViewingInStudio ? (
        <button
          type="button"
          className="pb-draft-viewing-btn"
          disabled
          aria-current="true"
        >
          Viewing
        </button>
      ) : editHref ? (
        <a
          href={editHref}
          target="_blank"
          rel="noopener noreferrer"
          className="pb-draft-open-btn"
          data-testid="brief-card-open-studio"
        >
          Open Folio ↗
        </a>
      ) : (
        <button type="button" className="pb-draft-open-btn" disabled>
          Open Folio ↗
        </button>
      )}
    </div>
  );

  // Collapsed state: single sleek ~48px strip at >= 440px, crisp 2-row card below 440px (zero redundant chips or empty middle box).
  if (!isPreviewOpen) {
    return (
      <section
        className="agent-card pb-draft-card pb-draft-card-collapsed"
        data-card-type="page-draft"
        data-folio-card-id={pageId ?? undefined}
        data-highlighted={isHighlighted ? 'true' : undefined}
        data-collapsed="true"
        aria-label={title}
      >
        <div className="pb-draft-strip" data-testid="folio-card-footer">
          <div className="pb-draft-strip-head">
            <span className="pb-draft-title-row">
              <span
                className="pb-draft-swatch"
                style={{ background: swatchBg }}
                aria-hidden="true"
              />
              <span className="pb-draft-title-text" title={title}>
                {title}
              </span>
            </span>
            <span className="pb-draft-strip-meta-wide">
              {sectionCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{sectionLabel}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              {statusNode}
              {walletCount > 1 && !isArchived && !isDeleted && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{walletCount} wallets</span>
                </>
              )}
            </span>
            <span className="pb-draft-strip-status-narrow">{statusNode}</span>
          </div>

          <div className="pb-draft-strip-foot">
            <div className="pb-draft-footer-left pb-draft-strip-count-narrow">
              <span className="pb-draft-count agent-card-muted">
                {isArchived
                  ? 'Archived · no longer stored'
                  : sectionCount > 0
                    ? sectionLabel
                    : walletCount > 1
                      ? `${walletCount} wallets`
                      : 'Folio'}
              </span>
            </div>
            {actionsNode}
          </div>
        </div>
      </section>
    );
  }

  const showExpandedControls = !isDeleted && !isArchived && !isViewingInStudio;

  return (
    <section
      className="agent-card pb-draft-card pb-draft-card-expanded"
      data-card-type="page-draft"
      data-folio-card-id={pageId ?? undefined}
      data-highlighted={isHighlighted ? 'true' : undefined}
      data-collapsed="false"
      aria-label={title}
    >
      <div className="agent-card-head pb-draft-expanded-head">
        <span className="agent-card-head-title">
          <span className="pb-draft-title-row">
            <span
              className="pb-draft-swatch"
              style={{ background: swatchBg }}
              aria-hidden="true"
            />
            <span className="pb-draft-title-text" title={title}>
              {title}
            </span>
          </span>
        </span>
        <span className="agent-card-head-meta">
          <span className="pb-draft-meta-inline">
            {statusNode}
            {walletCount > 1 && !isArchived && !isDeleted && (
              <span>· {walletCount} wallets</span>
            )}
          </span>
        </span>
      </div>

      {pageId && (
        <div className="pb-inline-preview-wrap" data-testid="brief-inline-preview">
          {isArchived ? (
            <div className="pb-inline-preview-archived" data-testid="folio-archived-notice">
              Archived · no longer stored
            </div>
          ) : inlinePreview?.loading && !previewData ? (
            <div className="pb-inline-preview-loading" aria-busy="true">
              Loading folio preview…
            </div>
          ) : inlinePreview?.error && !previewData ? (
            <div className="pb-inline-preview-error" role="alert">
              <span>{inlinePreview.error}</span>
              {onRetryPreview && (
                <button
                  type="button"
                  className="pb-draft-ghost-btn"
                  onClick={() => onRetryPreview(pageId)}
                >
                  Retry
                </button>
              )}
            </div>
          ) : previewPage && previewData ? (
            <div className="pb-inline-preview-frame">
              <div
                ref={handleViewportRef}
                className="pb-inline-preview-viewport"
                data-testid="folio-scaled-viewport"
                onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
              >
                <style>{scopedCss}</style>
                <div
                  className="pb-inline-preview-sizer"
                  style={{ height: `${scaledHeight}px` }}
                >
                  <div
                    ref={setScaledEl}
                    className="pb-inline-preview-scaled"
                    aria-hidden="true"
                    style={{
                      width: `${PREVIEW_CANVAS_WIDTH}px`,
                      transform: `scale(${previewScale})`,
                    }}
                  >
                    <div
                      className="pb-inline-preview-surface"
                      data-brief-scope={previewScopeAttr}
                      data-studio-palette={previewPage.spec.theme.palette}
                      data-preview-theme={previewColorMode === 'dark' ? 'dark' : undefined}
                    >
                      <PortfolioPageRenderer
                        spec={previewPage.spec}
                        data={previewData}
                        mode="public"
                      />
                    </div>
                  </div>
                </div>
              </div>
              <div
                className={`pb-inline-preview-fade${canScrollDown ? '' : ' pb-inline-preview-fade-hidden'}`}
                aria-hidden="true"
              />
            </div>
          ) : (
            <div className="pb-inline-preview-loading">Preparing preview…</div>
          )}

          {inlinePreview?.publishError && (
            <div className="pb-inline-publish-notice" role="status">
              {inlinePreview.publishError}
            </div>
          )}
        </div>
      )}

      <div className="agent-card-summary pb-draft-footer" data-testid="folio-card-footer">
        <div className="pb-draft-footer-left">
          {isArchived ? (
            <span className="agent-card-muted">Archived · no longer stored</span>
          ) : showExpandedControls && isLive && publicHref ? (
            <>
              <button
                type="button"
                className="pb-draft-ghost-btn"
                data-testid="brief-inline-copy-btn"
                onClick={() => void handleCopyLink()}
              >
                {copiedLink ? <CheckIcon /> : <CopyIcon />}
                <span>{copiedLink ? 'Copied' : 'Copy link'}</span>
              </button>
              <a
                href={publicHref}
                target="_blank"
                rel="noopener noreferrer"
                className="pb-draft-icon-link"
                aria-label="Open public folio"
                title="Open public folio"
                data-testid="brief-inline-open-public"
              >
                <ExternalArrowIcon size={12} />
              </a>
            </>
          ) : showExpandedControls && !isLive && onPublish && pageId ? (
            <button
              type="button"
              className="pb-draft-ghost-btn"
              data-testid="brief-inline-publish-btn"
              data-busy={inlinePreview?.publishing ? 'true' : undefined}
              aria-busy={Boolean(inlinePreview?.publishing) || undefined}
              disabled={Boolean(inlinePreview?.publishing)}
              onClick={() => onPublish(pageId)}
            >
              <BusyButtonLabel
                busy={Boolean(inlinePreview?.publishing)}
                label="Publish"
                busyLabel="Publishing"
              />
            </button>
          ) : (
            <span className="pb-draft-count agent-card-muted">
              {sectionCount > 0 ? sectionLabel : 'Folio'}
            </span>
          )}
        </div>

        {actionsNode}
      </div>
    </section>
  );
}
