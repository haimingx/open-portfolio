import { z } from 'zod';
import { resolveAnonymousPageActor } from '@/lib/agent-identity';
import {
  assertSameOrigin,
  checkPageMutationRateLimit,
  extractClientIp,
} from '@/lib/agent-rate-limit';
import {
  jsonNoStore,
  pageRateLimitedResponse,
  pageStorageUnavailableResponse,
  readPageJsonBody,
  serializePortfolioPage,
} from '@/lib/portfolio-pages/api-helpers';
import { MAX_PAGE_WALLETS } from '@/lib/portfolio-pages/constants';
import { canRemixPublicFolios, loadPublicPageBySlug } from '@/lib/portfolio-pages/public-loader';
import { resolveLensForSpec } from '@/lib/portfolio-pages/resolve';
import { PageSpecV1Schema } from '@/lib/portfolio-pages/spec';
import {
  getPortfolioPageStore,
  hasPortfolioPageStoreOverrideForTesting,
  PAGE_SLUG_RE,
  PortfolioPageLimitError,
} from '@/lib/portfolio-pages/store';

const CloneLensSchema = z.object({
  addresses: z.array(z.string().trim().min(1).max(100)).max(MAX_PAGE_WALLETS).optional(),
  vs: z.string().trim().min(1).max(100).nullable().optional(),
  tokens: z.array(z.string().trim().min(1).max(20)).max(4).optional(),
});

const CloneFolioRequestSchema = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(PAGE_SLUG_RE, 'Invalid folio slug.'),
  lens: CloneLensSchema.optional(),
});

/**
 * Clones a live published Folio's declarative spec (layout, palette, blocks — carrying over
 * any active ?address= / ?vs= / ?token= lens overrides) into a fresh Draft owned by the
 * requesting visitor, issuing an anonymous owner cookie on explicit mutation.
 */
export async function POST(request: Request): Promise<Response> {
  if (!assertSameOrigin(request)) {
    return jsonNoStore({ error: 'Forbidden cross-origin request' }, 403);
  }

  if (!canRemixPublicFolios() && !hasPortfolioPageStoreOverrideForTesting()) {
    return jsonNoStore(
      { error: 'Connect Postgres (DATABASE_URL) to remix folios.' },
      503,
    );
  }

  const bodyResult = await readPageJsonBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const parsed = CloneFolioRequestSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error: 'Invalid remix request',
        details: parsed.error.issues.map((i) => i.message),
      },
      400,
    );
  }

  const source = await loadPublicPageBySlug(parsed.data.slug);
  if (!source) {
    return jsonNoStore({ error: 'Folio not found' }, 404);
  }

  const actor = resolveAnonymousPageActor(request, { issueAnonIfMissing: true });
  if (!actor.anonId) {
    return jsonNoStore({ error: 'Unable to establish anonymous page identity' }, 401);
  }

  const rateLimit = await checkPageMutationRateLimit({
    ip: extractClientIp(request),
    actorKey: `a:${actor.anonId}`,
  });
  if (!rateLimit.allowed) {
    return pageRateLimitedResponse(rateLimit.retryAfterSec, actor.setCookieHeaders);
  }

  let candidateSpec = source.spec;
  const rawLens = parsed.data.lens;
  if (
    rawLens &&
    ((rawLens.addresses && rawLens.addresses.length > 0) ||
      Boolean(rawLens.vs) ||
      (rawLens.tokens && rawLens.tokens.length > 0))
  ) {
    const lensParams = new URLSearchParams();
    if (rawLens.addresses && rawLens.addresses.length > 0) {
      lensParams.set('address', rawLens.addresses.join(','));
    }
    if (rawLens.vs) {
      lensParams.set('vs', rawLens.vs);
    }
    if (rawLens.tokens && rawLens.tokens.length > 0) {
      lensParams.set('token', rawLens.tokens.join(','));
    }
    const resolvedLens = await resolveLensForSpec(source.spec, lensParams);
    candidateSpec = resolvedLens.effectiveSpec;
  }

  const clonedSpec = PageSpecV1Schema.parse(candidateSpec);
  const store = getPortfolioPageStore();
  try {
    const created = await store.createPage({
      ownerAnonId: actor.anonId,
      spec: clonedSpec,
      sourceSessionId: null,
    });
    return jsonNoStore({ page: serializePortfolioPage(created) }, 201, {
      setCookieHeaders: actor.setCookieHeaders,
    });
  } catch (error) {
    if (error instanceof PortfolioPageLimitError) {
      return jsonNoStore({ error: error.message }, 409, {
        setCookieHeaders: actor.setCookieHeaders,
      });
    }
    console.error('open-portfolio: cloning custom folio failed', error);
    return pageStorageUnavailableResponse(actor.setCookieHeaders);
  }
}
