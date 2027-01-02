import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { RateLimited } from '@/components/wallet-states';
import { DEFAULT_ANON_COOKIE_NAME } from '@/lib/agent-core';
import { resolveAnonymousPageActorFromCookieValue } from '@/lib/agent-identity';
import { ChaintableError } from '@/lib/chaintable';
import { isPortfolioAgentEnabled } from '@/lib/portfolio-agent/agent';
import { serializePortfolioPage } from '@/lib/portfolio-pages/api-helpers';
import { resolvePortfolioPageData } from '@/lib/portfolio-pages/resolve';
import { getPortfolioPageStore } from '@/lib/portfolio-pages/store';
import { FolioEditorView } from './folio-editor-view';

interface FolioEditRouteProps {
  params: Promise<{ slug: string }>;
}

async function resolveOwnedFolio(slug: string) {
  const trimmed = slug?.trim().toLowerCase();
  if (!trimmed) return null;
  const cookieStore = await cookies();
  const rawAnonCookie = cookieStore.get(DEFAULT_ANON_COOKIE_NAME)?.value;
  const anonId = resolveAnonymousPageActorFromCookieValue(rawAnonCookie);
  if (!anonId) return null;
  return getPortfolioPageStore().getPageBySlugForOwner(trimmed, anonId);
}

export async function generateMetadata({ params }: FolioEditRouteProps): Promise<Metadata> {
  const { slug } = await params;
  const page = await resolveOwnedFolio(slug).catch(() => null);
  return {
    title: page ? `${page.spec.title} · Folio` : 'Folio · Open Portfolio',
    robots: { index: false, follow: false },
  };
}

export default async function FolioEditorPage({ params }: FolioEditRouteProps) {
  const { slug } = await params;
  const page = await resolveOwnedFolio(slug);
  if (!page) notFound();

  const previewData = await resolvePortfolioPageData(page.spec).catch((error) => {
    if (error instanceof ChaintableError && error.status === 429) {
      return null;
    }
    throw error;
  });

  if (!previewData) return <RateLimited />;

  return (
    <FolioEditorView
      initialPage={serializePortfolioPage(page)}
      initialPreviewData={previewData}
      agentEnabled={isPortfolioAgentEnabled()}
    />
  );
}
