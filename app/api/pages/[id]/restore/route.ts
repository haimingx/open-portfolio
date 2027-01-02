import {
  guardOwnedPageMutation,
  jsonNoStore,
  pageNotFoundResponse,
  pageStorageUnavailableResponse,
  serializePortfolioPage,
} from '@/lib/portfolio-pages/api-helpers';
import { invalidatePortfolioPageCache } from '@/lib/portfolio-pages/public-loader';
import { getPortfolioPageStore } from '@/lib/portfolio-pages/store';

interface RestoreRouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, context: RestoreRouteContext): Promise<Response> {
  const { id: rawId } = await context.params;
  const guarded = await guardOwnedPageMutation(request, rawId);
  if (!guarded.ok) return guarded.response;
  const { id, anonId } = guarded.ctx;

  const store = getPortfolioPageStore();
  let restored;
  try {
    restored = await store.restorePage(id, anonId);
  } catch (error) {
    console.error('open-portfolio: restoring custom page failed', error);
    return pageStorageUnavailableResponse();
  }
  if (!restored) return pageNotFoundResponse();

  invalidatePortfolioPageCache(restored.slug);

  return jsonNoStore({ page: serializePortfolioPage(restored) }, 200);
}
