'use client';

import Link from 'next/link';
import { useCallback, useRef, useState } from 'react';
import { Brand } from '@/components/brand';
import { Credits } from '@/components/credit-links';
import { PortfolioPageRenderer } from '@/components/portfolio-blocks/page-renderer';
import { ShareFrame } from '@/components/share-dialog';
import { ThemeToggle } from '@/components/theme-toggle';
import { formatMoney } from '@/lib/format';
import { pageStyleCss } from '@/lib/page-style';
import type { ResolvedPortfolioPageData } from '@/lib/portfolio-pages/resolve';
import type { PageSpecV1 } from '@/lib/portfolio-pages/spec';
import type { CardStyle } from '@/lib/view-state';

export function CustomPageView({
  slug,
  spec,
  data,
}: {
  slug: string;
  spec: PageSpecV1;
  data: ResolvedPortfolioPageData;
}) {
  const { masthead } = data;
  const [activePalette, setActivePalette] = useState<CardStyle>(spec.theme.palette);
  const [shareOpen, setShareOpen] = useState(false);
  const shareButtonRef = useRef<HTMLButtonElement>(null);

  const closeShare = useCallback(() => {
    setShareOpen(false);
    shareButtonRef.current?.focus();
  }, []);

  const shareOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const shareUrl = `${shareOrigin}/p/${slug}`;
  const shareText =
    masthead.mode === 'compare' && masthead.compare
      ? `${masthead.compare.first.displayLabel} vs ${masthead.compare.second.displayLabel} on Open Portfolio`
      : `${masthead.title} · ${formatMoney(masthead.totalUsd)} on Open Portfolio`;
  const sharePost = `https://x.com/intent/post?${new URLSearchParams({
    text: shareText,
    url: shareUrl,
  })}`;
  const imageFor = (style: CardStyle) => `/p/${slug}/card?card=${style}`;

  const effectiveSpec: PageSpecV1 =
    activePalette === spec.theme.palette
      ? spec
      : { ...spec, theme: { ...spec.theme, palette: activePalette } };

  return (
    <div className="pb-page-shell">
      <style>{pageStyleCss(activePalette)}</style>

      <header className="top">
        <Brand compact />
        <div className="tools">
          <ThemeToggle />
          <button
            ref={shareButtonRef}
            type="button"
            className="primary"
            aria-haspopup="dialog"
            onClick={() => setShareOpen(true)}
          >
            Share
          </button>
        </div>
      </header>

      <PortfolioPageRenderer spec={effectiveSpec} data={data} mode="public" />

      <footer className="pb-footer">
        <p>
          Values are estimates from public on-chain data, not financial advice.{' '}
          <Link href="/" className="pb-footer-cta">
            Explore any wallet on Open Portfolio →
          </Link>
        </p>
        <p>
          <Credits />
        </p>
      </footer>

      {shareOpen && (
        <ShareFrame
          title={
            masthead.mode === 'compare'
              ? 'Share this comparison'
              : 'Share this portfolio brief'
          }
          card={activePalette}
          onCardChange={setActivePalette}
          imageFor={imageFor}
          preloadKey={slug}
          url={shareUrl}
          post={sharePost}
          fileName={`open-portfolio-${slug}.png`}
          alt={`${masthead.title} on Open Portfolio`}
          onClose={closeShare}
        />
      )}
    </div>
  );
}
