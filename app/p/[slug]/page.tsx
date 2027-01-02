import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { RateLimited } from '@/components/wallet-states';
import { ChaintableError } from '@/lib/chaintable';
import { formatMoney } from '@/lib/format';
import { loadPublicPageBySlug } from '@/lib/portfolio-pages/public-loader';
import { resolvePortfolioPageData } from '@/lib/portfolio-pages/resolve';
import { CustomPageView } from './custom-page-view';
import './custom-page.css';

interface PageRouteProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: PageRouteProps): Promise<Metadata> {
  const { slug } = await params;
  const page = await loadPublicPageBySlug(slug).catch(() => null);
  if (!page) return {};

  const data = await resolvePortfolioPageData(page.spec).catch(() => null);
  const title =
    data && page.spec.hero.mode !== 'compare'
      ? `${page.spec.title} · ${formatMoney(data.masthead.totalUsd)}`
      : page.spec.title;
  const description =
    page.spec.subtitle || 'Live on-chain portfolio brief on Open Portfolio.';
  const image = `/p/${page.slug}/card?card=${page.spec.theme.palette}`;

  return {
    title,
    description,
    // Keep unlisted and Phase 1 custom pages out of search engines while allowing social cards.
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

export default async function CustomPortfolioPage({ params }: PageRouteProps) {
  const { slug } = await params;
  const page = await loadPublicPageBySlug(slug);
  if (!page) notFound();

  const data = await resolvePortfolioPageData(page.spec).catch((error) => {
    if (error instanceof ChaintableError && error.status === 429) {
      return null;
    }
    throw error;
  });

  if (!data) return <RateLimited />;

  return <CustomPageView slug={page.slug} spec={page.spec} data={data} />;
}
