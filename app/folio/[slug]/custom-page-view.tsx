'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  PageControllerProvider,
  usePageController,
} from '@/components/agent/page-controller';
import { Brand } from '@/components/brand';
import { Credits } from '@/components/credit-links';
import { PortfolioPageRenderer } from '@/components/portfolio-blocks/page-renderer';
import { BusyButtonLabel } from '@/components/portfolio-blocks/primitives';
import { ShareFrame } from '@/components/share-dialog';
import { ThemeToggle } from '@/components/theme-toggle';
import { pageStyleCss } from '@/lib/page-style';
import type { ResolvedPortfolioPageData } from '@/lib/portfolio-pages/resolved-types';
import type { PageSpecV1 } from '@/lib/portfolio-pages/spec';
import {
  buildFolioLensQuery,
  buildFolioPageContext,
  buildFolioShareMeta,
} from '@/lib/portfolio-pages/view-helpers';
import type { CardStyle } from '@/lib/view-state';

function PublicFolioSurface({
  slug,
  spec,
  data,
  isOwner,
  canRemix,
  activePalette,
  onOpenShare,
  shareButtonRef,
}: {
  slug: string;
  spec: PageSpecV1;
  data: ResolvedPortfolioPageData;
  isOwner: boolean;
  canRemix: boolean;
  activePalette: CardStyle;
  onOpenShare: () => void;
  shareButtonRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const router = useRouter();
  const { agentEnabled, isOpen, toggleAgent, registerAskButton } = usePageController();
  const [remixing, setRemixing] = useState(false);
  const [remixError, setRemixError] = useState<string | null>(null);

  const handleRemix = useCallback(async () => {
    if (remixing) return;
    setRemixing(true);
    setRemixError(null);
    try {
      const { masthead } = data;
      const lensPayload = masthead.isLensOverridden
        ? {
            ...(masthead.isAddressOverridden && masthead.activeAddresses.length > 0
              ? { addresses: masthead.activeAddresses }
              : {}),
            ...(masthead.isTokenOverridden && masthead.activeTokens.length > 0
              ? { tokens: masthead.activeTokens }
              : {}),
          }
        : undefined;
      const res = await fetch('/api/pages/clone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug,
          ...(lensPayload ? { lens: lensPayload } : {}),
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        page?: { slug?: string };
        error?: string;
      } | null;
      if (!res.ok || !body?.page?.slug) {
        setRemixError(body?.error || 'Could not customize this folio right now.');
        setRemixing(false);
        return;
      }
      router.push(`/folio/${encodeURIComponent(body.page.slug)}/edit`);
    } catch {
      setRemixError('Could not customize this folio right now.');
      setRemixing(false);
    }
  }, [data, remixing, router, slug]);

  const effectiveSpec: PageSpecV1 =
    activePalette === spec.theme.palette
      ? spec
      : { ...spec, theme: { ...spec.theme, palette: activePalette } };

  return (
    <div className="pb-page-shell">
      <style>{pageStyleCss(activePalette)}</style>

      <header className="top pb-public-top">
        <div className="pb-top-left">
          <Brand compact />
          <span className="pb-top-sep" aria-hidden="true" />
          <span className="pb-top-folio-id" data-testid="public-folio-id">
            <span className="pb-top-folio-badge">Folio</span>
            <span className="pb-top-folio-slug">{slug}</span>
          </span>
        </div>

        <div className="tools">
          {agentEnabled && (
            <button
              ref={registerAskButton}
              type="button"
              className="text-btn"
              aria-expanded={isOpen}
              data-testid="public-folio-ask-btn"
              onClick={toggleAgent}
            >
              Ask
            </button>
          )}
          {isOwner ? (
            <Link
              href={`/folio/${encodeURIComponent(slug)}/edit`}
              className="text-btn pb-top-action-link"
              data-testid="public-folio-edit-link"
            >
              Edit
            </Link>
          ) : canRemix ? (
            <button
              type="button"
              className="text-btn"
              title="Customize a copy of this Folio with any wallet"
              data-testid="public-folio-customize-btn"
              data-busy={remixing ? 'true' : undefined}
              aria-busy={remixing || undefined}
              disabled={remixing}
              onClick={() => void handleRemix()}
            >
              <BusyButtonLabel busy={remixing} label="Customize" busyLabel="Opening" />
            </button>
          ) : null}
          <ThemeToggle />
          <button
            ref={shareButtonRef}
            type="button"
            className="primary"
            aria-haspopup="dialog"
            data-testid="public-folio-share-btn"
            onClick={onOpenShare}
          >
            Share
          </button>
        </div>
      </header>

      {remixError && (
        <div className="pb-public-notice" role="status">
          <span>{remixError}</span>
          <button
            type="button"
            className="pb-public-notice-dismiss"
            onClick={() => setRemixError(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      <PortfolioPageRenderer spec={effectiveSpec} data={data} mode="public" slug={slug} />

      <footer className="pb-footer">
        <p>
          Values are estimates from public on-chain data, not financial advice.{' '}
          {agentEnabled ? (
            <Link href="/chat" className="pb-footer-cta" data-testid="public-folio-create-link">
              Create your own Folio →
            </Link>
          ) : (
            <Link href="/" className="pb-footer-cta">
              Explore any wallet on Open Portfolio →
            </Link>
          )}
        </p>
        <p>
          <Credits />
        </p>
      </footer>
    </div>
  );
}

export function CustomPageView({
  slug,
  spec,
  data,
  isOwner = false,
  agentEnabled = true,
  canRemix = false,
}: {
  slug: string;
  spec: PageSpecV1;
  data: ResolvedPortfolioPageData;
  isOwner?: boolean;
  agentEnabled?: boolean;
  canRemix?: boolean;
}) {
  const { masthead } = data;
  const [activePalette, setActivePalette] = useState<CardStyle>(spec.theme.palette);
  const [shareOpen, setShareOpen] = useState(false);
  const shareButtonRef = useRef<HTMLButtonElement>(null);

  const openShare = useCallback((options?: { card?: CardStyle }) => {
    if (options?.card) setActivePalette(options.card);
    setShareOpen(true);
  }, []);

  const closeShare = useCallback(() => {
    setShareOpen(false);
    shareButtonRef.current?.focus();
  }, []);

  const pageContext = useMemo(() => buildFolioPageContext(masthead), [masthead]);
  const activeLensQuery = buildFolioLensQuery(masthead);
  const shareOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const { shareUrl, sharePost } = buildFolioShareMeta({
    slug,
    masthead,
    origin: shareOrigin,
    lensQuery: activeLensQuery,
  });
  const imageFor = (style: CardStyle) =>
    `/folio/${slug}/card${buildFolioLensQuery(masthead, { card: style })}`;

  return (
    <PageControllerProvider
      pageContext={pageContext}
      agentEnabled={agentEnabled}
      defaultOpen={false}
      onOpenShare={openShare}
    >
      <PublicFolioSurface
        slug={slug}
        spec={spec}
        data={data}
        isOwner={isOwner}
        canRemix={canRemix}
        activePalette={activePalette}
        onOpenShare={() => openShare()}
        shareButtonRef={shareButtonRef}
      />

      {shareOpen && (
        <ShareFrame
          title={
            masthead.displayMode === 'compare'
              ? 'Share this comparison'
              : 'Share this folio'
          }
          card={activePalette}
          onCardChange={setActivePalette}
          imageFor={imageFor}
          preloadKey={`${slug}${activeLensQuery}`}
          url={shareUrl}
          post={sharePost}
          fileName={`open-portfolio-${slug}.png`}
          alt={`${masthead.title} on Open Portfolio`}
          onClose={closeShare}
        />
      )}
    </PageControllerProvider>
  );
}
