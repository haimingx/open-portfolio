'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { Brand } from '@/components/brand';
import { CheckIcon, ChevronDownIcon, ExternalArrowIcon, MoonIcon, SunIcon } from '@/components/icons';
import { PortfolioPageRenderer } from '@/components/portfolio-blocks/page-renderer';
import { BusyButtonLabel, FolioStatus } from '@/components/portfolio-blocks/primitives';
import { ShareFrame } from '@/components/share-dialog';
import { CARD_DESIGNS } from '@/lib/card';
import { BLOCK_META } from '@/lib/portfolio-pages/block-meta';
import { PAGE_PALETTES, type PagePalette } from '@/lib/portfolio-pages/constants';
import { pageSwatchBackground, scopedPageStyleCss } from '@/lib/portfolio-pages/theme';
import { buildFolioShareMeta } from '@/lib/portfolio-pages/view-helpers';
import { useOutsidePress } from '@/lib/use-outside-press';
import type { CardStyle } from '@/lib/view-state';
import type { PageStudioController } from './use-page-studio';

function subscribeHostTheme(cb: () => void): () => void {
  const mql = window.matchMedia('(prefers-color-scheme: dark)');
  mql.addEventListener('change', cb);
  const observer = new MutationObserver(cb);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  return () => {
    mql.removeEventListener('change', cb);
    observer.disconnect();
  };
}

function getHostTheme(): 'light' | 'dark' {
  const attr = document.documentElement.dataset.theme;
  if (attr === 'dark') return 'dark';
  if (attr === 'light') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export interface PageStudioCanvasProps {
  studio: PageStudioController;
  onAskBlock: (blockId: string, blockTitle?: string) => void;
  agentEnabled?: boolean;
  isAssistantOpen?: boolean;
  onToggleAssistant?: () => void;
  registerAskButton?: (node: HTMLButtonElement | null) => void;
}

export function PageStudioCanvas({
  studio,
  onAskBlock,
  agentEnabled = true,
  isAssistantOpen = false,
  onToggleAssistant,
  registerAskButton,
}: PageStudioCanvasProps) {
  const {
    activePage,
    previewData,
    studioLoading,
    studioSaving,
    studioSavedRecently,
    studioError,
    publishState,
    retryLoad,
    clearStudioError,
    clearPublishNotice,
    updateTitle,
    updatePalette,
    moveBlock,
    removeBlock,
    publishPage,
    unpublishPage,
  } = studio;

  const hostTheme = useSyncExternalStore<'light' | 'dark'>(
    subscribeHostTheme,
    getHostTheme,
    () => 'light',
  );
  const [themeOverrides, setThemeOverrides] = useState<Record<string, 'light' | 'dark'>>({});
  const [editingTitle, setEditingTitle] = useState<{ pageId: string; value: string } | null>(null);
  const [paletteMenuOpen, setPaletteMenuOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareCardOverride, setShareCardOverride] = useState<{
    pageId: string;
    card: CardStyle;
  } | null>(null);

  const shareBtnRef = useRef<HTMLButtonElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const paletteMenuRef = useRef<HTMLDivElement>(null);
  const paletteTriggerRef = useRef<HTMLButtonElement>(null);

  useOutsidePress(paletteMenuRef, paletteMenuOpen, () => setPaletteMenuOpen(false));

  useEffect(() => {
    if (!paletteMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopImmediatePropagation();
      event.preventDefault();
      setPaletteMenuOpen(false);
      paletteTriggerRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [paletteMenuOpen]);

  const pageId = activePage?.id ?? null;
  const pageTitle = activePage?.spec.title ?? '';
  const titleDraft =
    editingTitle && editingTitle.pageId === pageId ? editingTitle.value : pageTitle;

  const activePalette: PagePalette = activePage?.spec.theme.palette ?? 'vivid';
  const activeDesign = CARD_DESIGNS[activePalette];
  const colorModePref = activePage?.spec.theme.colorMode ?? 'auto';
  const previewThemeOverride = pageId ? (themeOverrides[pageId] ?? null) : null;
  const effectivePreviewTheme: 'light' | 'dark' =
    previewThemeOverride ??
    (colorModePref === 'light' || colorModePref === 'dark' ? colorModePref : hostTheme);

  const shareCardStyle: CardStyle =
    shareCardOverride && shareCardOverride.pageId === pageId
      ? shareCardOverride.card
      : activePalette;

  const handleTitleCommit = useCallback(() => {
    const trimmed = titleDraft.trim();
    setEditingTitle(null);
    if (!trimmed || trimmed === pageTitle) return;
    void updateTitle(trimmed);
  }, [pageTitle, titleDraft, updateTitle]);

  const handleTitleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        titleInputRef.current?.blur();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setEditingTitle(null);
        titleInputRef.current?.blur();
      }
    },
    [],
  );

  const handleAskBlock = useCallback(
    (blockId: string, blockTitle?: string) => {
      const matched = activePage?.spec.blocks.find((b) => b.id === blockId);
      const label =
        blockTitle ||
        matched?.title ||
        (matched ? BLOCK_META[matched.type].defaultTitle : undefined) ||
        blockId;
      onAskBlock(blockId, label);
    },
    [activePage, onAskBlock],
  );

  const isPublished = Boolean(activePage && activePage.visibility !== 'draft');
  const shareOrigin = typeof window !== 'undefined' ? window.location.origin : '';

  const closeShare = useCallback(() => {
    setShareOpen(false);
    shareBtnRef.current?.focus();
  }, []);

  const handleUnpublish = useCallback(async () => {
    const ok = await unpublishPage();
    if (ok) {
      setShareOpen(false);
    }
  }, [unpublishPage]);

  const scopedCss = scopedPageStyleCss(
    activePalette,
    effectivePreviewTheme,
    '.studio-preview-surface',
  );

  const { shareUrl, sharePost } =
    activePage && previewData
      ? buildFolioShareMeta({
          slug: activePage.slug,
          masthead: previewData.masthead,
          titleOverride: activePage.spec.title,
          origin: shareOrigin,
        })
      : {
          shareUrl: activePage ? `${shareOrigin}/folio/${activePage.slug}` : '',
          sharePost: '',
        };

  return (
    <div className="studio-canvas-shell" data-testid="studio-canvas-shell">
      <section
        className="studio-canvas"
        aria-label="Folio editor"
        data-testid="page-studio-canvas"
      >
        <header className="studio-topbar" data-testid="studio-topbar">
          <div className="studio-topbar-left">
            <div className="studio-brand-slot">
              <Brand compact />
            </div>
            <span className="studio-topbar-divider" aria-hidden="true" />
            <div className="studio-title-group">
              <div className="studio-title-wrap">
                <span className="studio-title-sizer" aria-hidden="true">
                  {titleDraft || 'Untitled Folio'}
                </span>
                <input
                  ref={titleInputRef}
                  type="text"
                  size={1}
                  className="studio-title-input"
                  aria-label="Folio title"
                  data-testid="studio-title-input"
                  maxLength={80}
                  value={titleDraft}
                  placeholder="Untitled Folio"
                  disabled={!activePage}
                  onChange={(e) => {
                    if (!pageId) return;
                    setEditingTitle({ pageId, value: e.target.value });
                  }}
                  onBlur={handleTitleCommit}
                  onKeyDown={handleTitleKeyDown}
                />
              </div>
              {activePage && (
                <FolioStatus
                  status={isPublished ? 'live' : 'draft'}
                  className="studio-status-inline"
                  testId="studio-status-badge"
                />
              )}
              {studioSaving ? (
                <span className="studio-saving-note" role="status">
                  Saving…
                </span>
              ) : studioSavedRecently ? (
                <span className="studio-saving-note" role="status">
                  Saved
                </span>
              ) : null}
            </div>
          </div>

          <div className="studio-topbar-actions">
            <div className="menu studio-palette-menu" ref={paletteMenuRef}>
              <button
                ref={paletteTriggerRef}
                type="button"
                className="studio-palette-trigger"
                aria-haspopup="menu"
                aria-expanded={paletteMenuOpen}
                aria-label={`Palette: ${activeDesign.name}`}
                data-testid="studio-palette-trigger"
                disabled={!activePage}
                onClick={() => setPaletteMenuOpen((prev) => !prev)}
              >
                <span
                  className="studio-palette-swatch"
                  style={{ background: pageSwatchBackground(activeDesign) }}
                  aria-hidden="true"
                />
                <span className="studio-palette-trigger-name">{activeDesign.name}</span>
                <ChevronDownIcon size={10} />
              </button>

              {paletteMenuOpen && (
                <div
                  className="popover studio-palette-popover"
                  role="menu"
                  aria-label="Choose folio palette"
                  data-testid="studio-palette-popover"
                >
                  {PAGE_PALETTES.map((palette) => {
                    const design = CARD_DESIGNS[palette];
                    const selected = activePalette === palette;
                    return (
                      <button
                        key={palette}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        className="studio-palette-option"
                        data-palette={palette}
                        onClick={() => {
                          setPaletteMenuOpen(false);
                          void updatePalette(palette);
                        }}
                      >
                        <span className="studio-palette-option-left">
                          <span
                            className="studio-palette-swatch"
                            style={{ background: pageSwatchBackground(design) }}
                            aria-hidden="true"
                          />
                          <span>{design.name}</span>
                        </span>
                        {selected && <CheckIcon />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <button
              type="button"
              className="studio-theme-btn"
              aria-label={
                effectivePreviewTheme === 'dark'
                  ? 'Switch preview to light theme'
                  : 'Switch preview to dark theme'
              }
              title={
                effectivePreviewTheme === 'dark'
                  ? 'Preview light mode'
                  : 'Preview dark mode'
              }
              aria-pressed={effectivePreviewTheme === 'dark'}
              data-testid="studio-theme-toggle"
              disabled={!activePage}
              onClick={() => {
                if (!pageId) return;
                setThemeOverrides((prev) => ({
                  ...prev,
                  [pageId]: effectivePreviewTheme === 'dark' ? 'light' : 'dark',
                }));
              }}
            >
              {effectivePreviewTheme === 'dark' ? <SunIcon /> : <MoonIcon />}
            </button>

            {agentEnabled && onToggleAssistant && (
              <button
                ref={registerAskButton}
                type="button"
                className="studio-ask-btn"
                aria-expanded={isAssistantOpen}
                data-testid="studio-ask-toggle"
                onClick={onToggleAssistant}
              >
                Ask
              </button>
            )}

            {isPublished && activePage ? (
              <>
                <a
                  href={`/folio/${activePage.slug}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="studio-theme-btn"
                  aria-label="Open public folio"
                  title="Open public folio"
                  data-testid="studio-open-link"
                >
                  <ExternalArrowIcon size={14} />
                </a>
                <button
                  ref={shareBtnRef}
                  type="button"
                  className="studio-primary-btn"
                  aria-haspopup="dialog"
                  data-testid="studio-share-btn"
                  onClick={() => setShareOpen(true)}
                >
                  Share
                </button>
              </>
            ) : (
              <button
                type="button"
                className="studio-primary-btn"
                data-testid="studio-publish-btn"
                data-busy={publishState.status === 'publishing' ? 'true' : undefined}
                aria-busy={publishState.status === 'publishing' || undefined}
                disabled={!activePage || publishState.status === 'publishing'}
                onClick={() => void publishPage()}
              >
                <BusyButtonLabel
                  busy={publishState.status === 'publishing'}
                  label="Publish"
                  busyLabel="Publishing"
                />
              </button>
            )}
          </div>
        </header>

        {publishState.status === 'error' && publishState.message && (
          <div
            className="studio-notice"
            role="status"
            data-testid="studio-publish-notice"
          >
            <span>{publishState.message}</span>
            <button
              type="button"
              className="studio-notice-dismiss"
              onClick={clearPublishNotice}
            >
              Dismiss
            </button>
          </div>
        )}

        {studioError && previewData && (
          <div className="studio-notice studio-notice-error" role="alert">
            <span>{studioError}</span>
            <button
              type="button"
              className="studio-notice-dismiss"
              onClick={clearStudioError}
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="studio-preview-scroll" data-testid="studio-preview-scroll">
          {studioLoading && !previewData ? (
            <div className="studio-skeleton" data-testid="studio-loading" aria-busy="true">
              <div className="studio-skel-bar studio-skel-tag" />
              <div className="studio-skel-bar studio-skel-hero" />
              <div className="studio-skel-bar studio-skel-sub" />
              <div className="studio-skel-strata" />
              <div className="studio-skel-row" />
              <div className="studio-skel-row" />
            </div>
          ) : studioError && !previewData ? (
            <div className="studio-error-state" role="alert" data-testid="studio-error">
              <p className="studio-error-msg">{studioError}</p>
              <button
                type="button"
                className="studio-secondary-btn"
                onClick={() => void retryLoad()}
              >
                Retry
              </button>
            </div>
          ) : activePage && previewData ? (
            <>
              <style>{scopedCss}</style>
              <div
                className="studio-preview-surface"
                data-testid="studio-preview-surface"
                data-studio-palette={activePalette}
                data-studio-theme={effectivePreviewTheme}
              >
                <PortfolioPageRenderer
                  spec={activePage.spec}
                  data={previewData}
                  mode="studio"
                  onMoveBlock={(blockId, dir) => void moveBlock(blockId, dir)}
                  onRemoveBlock={(blockId) => void removeBlock(blockId)}
                  onAskBlock={handleAskBlock}
                />
              </div>
            </>
          ) : (
            <div className="studio-empty-state">
              <p className="studio-empty-title">No folio loaded</p>
              <p className="studio-empty-sub">
                Ask Assistant to build a custom portfolio folio to preview and publish it here.
              </p>
            </div>
          )}
        </div>
      </section>

      {shareOpen && isPublished && activePage && previewData && (
        <ShareFrame
          scoped
          title={
            previewData.masthead.mode === 'compare'
              ? 'Share this comparison'
              : 'Share this folio'
          }
          card={shareCardStyle}
          onCardChange={(card) => {
            if (!pageId) return;
            setShareCardOverride({ pageId, card });
          }}
          imageFor={(style) => `/folio/${activePage.slug}/card?card=${style}`}
          preloadKey={`${activePage.slug}-${activePage.revision}`}
          url={shareUrl}
          post={sharePost}
          fileName={`open-portfolio-${activePage.slug}.png`}
          alt={`${activePage.spec.title} on Open Portfolio`}
          onClose={closeShare}
          footer={
            <div className="studio-share-footer">
              <span className="studio-share-footer-note">
                Changes auto-save live to this link.
              </span>
              <button
                type="button"
                className="studio-unpublish-btn"
                data-testid="studio-unpublish-btn"
                data-busy={publishState.status === 'publishing' ? 'true' : undefined}
                aria-busy={publishState.status === 'publishing' || undefined}
                disabled={publishState.status === 'publishing'}
                onClick={() => void handleUnpublish()}
              >
                <BusyButtonLabel
                  busy={publishState.status === 'publishing'}
                  label="Unpublish"
                  busyLabel="Unpublishing"
                />
              </button>
            </div>
          }
        />
      )}
    </div>
  );
}
