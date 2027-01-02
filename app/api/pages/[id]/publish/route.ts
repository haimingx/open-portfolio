import { z } from 'zod';
import { assertSameOrigin } from '@/lib/agent-rate-limit';
import { isDatabaseConfigured } from '@/lib/db';
import {
  guardOwnedPageMutation,
  jsonNoStore,
  pageNotFoundResponse,
  pageStorageUnavailableResponse,
  readPageJsonBody,
} from '@/lib/portfolio-pages/api-helpers';
import { PAGE_VISIBILITIES } from '@/lib/portfolio-pages/constants';
import { invalidatePortfolioPageCache } from '@/lib/portfolio-pages/public-loader';
import { getPortfolioPageStore } from '@/lib/portfolio-pages/store';

interface PublishRouteContext {
  params: Promise<{ id: string }>;
}

const publishBodySchema = z.object({
  visibility: z.enum(PAGE_VISIBILITIES).default('unlisted'),
});

export async function POST(request: Request, context: PublishRouteContext): Promise<Response> {
  if (!assertSameOrigin(request)) {
    return jsonNoStore({ error: 'Forbidden cross-origin request' }, 403);
  }

  const { id: rawId } = await context.params;
  const bodyResult = await readPageJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = publishBodySchema.safeParse(bodyResult.data ?? {});
  if (!parsed.success) {
    return jsonNoStore(
      {
        error: 'Invalid publish request',
        details: parsed.error.issues.map((i) => i.message),
      },
      400,
    );
  }

  if (!isDatabaseConfigured()) {
    return jsonNoStore(
      { error: 'Connect Postgres (DATABASE_URL) to publish durable share links.' },
      503,
    );
  }

  const guarded = await guardOwnedPageMutation(request, rawId, { rateLimit: 'publish' });
  if (!guarded.ok) return guarded.response;
  const { id, anonId } = guarded.ctx;

  const store = getPortfolioPageStore();
  let updated;
  try {
    updated = await store.setPageVisibility(id, anonId, parsed.data.visibility);
  } catch (error) {
    console.error('open-portfolio: publishing custom page failed', error);
    return pageStorageUnavailableResponse();
  }
  if (!updated) return pageNotFoundResponse();

  invalidatePortfolioPageCache(updated.slug);

  return jsonNoStore(
    {
      slug: updated.slug,
      url: `/folio/${updated.slug}`,
      cardUrl: `/folio/${updated.slug}/card`,
      visibility: updated.visibility,
      publishedAt: updated.publishedAt,
      expiresAt: updated.expiresAt,
      revision: updated.revision,
    },
    200,
  );
}
