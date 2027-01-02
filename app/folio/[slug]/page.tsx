import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { RateLimited } from '@/components/wallet-states';
import { resolveServerActor } from '@/lib/agent-identity';
import { ChaintableError } from '@/lib/chaintable';
import { formatMoney, formatPrice } from '@/lib/format';
import { isPortfolioAgentEnabled } from '@/lib/portfolio-agent/agent';
import { requiresComparePair } from '@/lib/portfolio-pages/entities';
import { parseLensSearchParams, type RawSearchParams } from '@/lib/portfolio-pages/lens-url';
import { canRemixPublicFolios, loadPublicPageBySlug } from '@/lib/portfolio-pages/public-loader';
import {
  resolveLensForSpec,
  resolvePortfolioPageData,
} from '@/lib/portfolio-pages/resolve';
import { buildFolioLensQuery } from '@/lib/portfolio-pages/view-helpers';
import { CustomPageView } from './custom-page-view';

interface PageRouteProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function canonicalLensCacheKey(sp: RawSearchParams): string {
  const parsed = parseLensSearchParams(sp);
  return JSON.stringify([parsed.addresses, parsed.vsAddress, parsed.tokens, parsed.error]);
}

/**
 * Per-request deduplicated SSR loader: shares a single lens + portfolio/market resolution pass
 * across `generateMetadata()` and `CustomPortfolioPage()` (keyed on primitive strings for React.cache()).
 */
const loadResolvedPublicFolio = cache(
  async (slug: string, serializedLens: string) => {
    const page = await loadPublicPageBySlug(slug);
    if (!page) return null;

    const [addresses, vsAddress, tokens, error] = JSON.parse(serializedLens) as [
      string[],
      string | null,
      string[],
      string | null,
    ];
    const lensInput =
      addresses.length > 0 || vsAddress || tokens.length > 0 || error
        ? { addresses, vsAddress, tokens, error }
        : null;

    const lens = await resolveLensForSpec(page.spec, lensInput);
    const data = await resolvePortfolioPageData(page.spec, { lens }).catch((err) => {
      if (err instanceof ChaintableError && err.status === 429) {
        return null;
      }
      throw err;
    });

    return { page, lens, data };
  },
);

export async function generateMetadata({
  params,
  searchParams,
}: PageRouteProps): Promise<Metadata> {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const resolved = await loadResolvedPublicFolio(slug, canonicalLensCacheKey(sp)).catch(() => null);
  if (!resolved) return {};

  const { page, lens, data } = resolved;
  let title = page.spec.title;
  if (data) {
    if (data.masthead.displayMode === 'market') {
      const spot = data.masthead.primaryToken?.priceUsd;
      title =
        typeof spot === 'number'
          ? `${page.spec.title} · ${formatPrice(spot)}`
          : page.spec.title;
    } else if (data.masthead.displayMode === 'wallet') {
      title = `${page.spec.title} · ${formatMoney(data.masthead.totalUsd)}`;
    }
  }

  const description =
    page.spec.subtitle || 'Live on-chain portfolio folio on Open Portfolio.';
  const cardQs = buildFolioLensQuery(
    {
      ...lens,
      requiresComparePair: requiresComparePair(page.spec),
    },
    { card: page.spec.theme.palette },
  );
  const image = `/folio/${page.slug}/card${cardQs}`;

  return {
    title,
    description,
    // Keep unlisted folios out of search engines while allowing social cards.
    robots: { index: false },
    openGraph: {
      title,
      description,
      images: [{ url: image, width: 1200, height: 630 }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [image],
    },
  };
}

export default async function CustomPortfolioPage({
  params,
  searchParams,
}: PageRouteProps) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const [resolved, resolvedActor] = await Promise.all([
    loadResolvedPublicFolio(slug, canonicalLensCacheKey(sp)),
    // Read-only ownership check without issuing unsolicited cookies on public reads.
    resolveServerActor(await headers()).catch(() => ({
      actor: null,
      user: null,
      setCookieHeaders: [],
      mergedAnonymousCount: 0,
    })),
  ]);

  if (!resolved) notFound();
  if (!resolved.data) return <RateLimited />;

  const { page, lens, data } = resolved;
  const viewerAnonId = resolvedActor.actor?.anonId ?? null;
  const isOwner = Boolean(viewerAnonId && viewerAnonId === page.ownerAnonId);

  return (
    <CustomPageView
      slug={page.slug}
      spec={lens.effectiveSpec}
      data={data}
      isOwner={isOwner}
      agentEnabled={isPortfolioAgentEnabled()}
      canRemix={canRemixPublicFolios()}
    />
  );
}
