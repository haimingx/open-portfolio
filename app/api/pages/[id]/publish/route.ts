import { z } from 'zod';
import { resolveAnonymousPageActor } from '@/lib/agent-identity';
import {
  assertSameOrigin,
  checkPagePublishRateLimit,
  extractClientIp,
} from '@/lib/agent-rate-limit';
import { isDatabaseConfigured } from '@/lib/db';
import {
  jsonNoStore,
  pageNotFoundResponse,
  pageRateLimitedResponse,
  pageStorageUnavailableResponse,
  readPageJsonBody,
} from '@/lib/portfolio-pages/api-helpers';
import { invalidatePortfolioPageCache } from '@/lib/portfolio-pages/public-loader';
import { PAGE_VISIBILITIES } from '@/lib/portfolio-pages/spec';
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

  const bodyResult = await readPageJsonBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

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

  const { id } = await context.params;
  if (!id?.trim()) return pageNotFoundResponse();

  const actor = resolveAnonymousPageActor(request, { issueAnonIfMissing: false });
  if (!actor.anonId) return pageNotFoundResponse();

  const rateLimit = await checkPagePublishRateLimit({
    ip: extractClientIp(request),
    actorKey: `a:${actor.anonId}`,
  });
  if (!rateLimit.allowed) {
    return pageRateLimitedResponse(rateLimit.retryAfterSec);
  }

  const store = getPortfolioPageStore();
  let updated;
  try {
    updated = await store.setPageVisibility(id, actor.anonId, parsed.data.visibility);
  } catch (error) {
    console.error('open-portfolio: publishing custom page failed', error);
    return pageStorageUnavailableResponse();
  }
  if (!updated) return pageNotFoundResponse();

  invalidatePortfolioPageCache(updated.slug);

  const url = `/p/${updated.slug}`;
  const cardUrl = `/p/${updated.slug}/card`;

  return jsonNoStore(
    {
      slug: updated.slug,
      url,
      cardUrl,
      visibility: updated.visibility,
      publishedAt: updated.publishedAt,
      expiresAt: updated.expiresAt,
      revision: updated.revision,
    },
    200,
  );
}
