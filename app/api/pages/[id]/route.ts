import { resolveAnonymousPageActor } from '@/lib/agent-identity';
import { checkSessionRateLimit, extractClientIp } from '@/lib/agent-rate-limit';
import {
  guardOwnedPageMutation,
  jsonNoStore,
  pageNotFoundResponse,
  pageRateLimitedResponse,
  pageStorageUnavailableResponse,
  PatchPageRequestSchema,
  readPageJsonBody,
  resolveRawPatchOps,
  resolveRawSpec,
  respondWithOptionalPreview,
} from '@/lib/portfolio-pages/api-helpers';
import { invalidatePortfolioPageCache } from '@/lib/portfolio-pages/public-loader';
import { applyPagePatchOps, type PageSpecV1 } from '@/lib/portfolio-pages/spec';
import { getPortfolioPageStore } from '@/lib/portfolio-pages/store';

interface PageRouteContext {
  params: Promise<{ id: string }>;
}

function flagParam(request: Request, name: string): boolean {
  const param = new URL(request.url).searchParams.get(name);
  return param === '1' || param === 'true';
}

export async function GET(request: Request, context: PageRouteContext): Promise<Response> {
  const rateLimit = await checkSessionRateLimit({ ip: extractClientIp(request) });
  if (!rateLimit.allowed) {
    return pageRateLimitedResponse(rateLimit.retryAfterSec);
  }

  const { id } = await context.params;
  if (!id?.trim()) return pageNotFoundResponse();

  const actor = resolveAnonymousPageActor(request, { issueAnonIfMissing: false });
  if (!actor.anonId) return pageNotFoundResponse();

  const store = getPortfolioPageStore();
  let page;
  try {
    page = await store.getPageByIdForOwner(id, actor.anonId, {
      includeDeleted: flagParam(request, 'includeDeleted'),
    });
  } catch (error) {
    console.error('open-portfolio: loading custom page failed', error);
    return pageStorageUnavailableResponse();
  }
  if (!page) return pageNotFoundResponse();

  return respondWithOptionalPreview(
    page,
    flagParam(request, 'includePreview'),
    'resolving custom page preview',
  );
}

export async function PATCH(request: Request, context: PageRouteContext): Promise<Response> {
  const { id: rawId } = await context.params;
  const guarded = await guardOwnedPageMutation(request, rawId);
  if (!guarded.ok) return guarded.response;
  const { id, anonId } = guarded.ctx;

  const bodyResult = await readPageJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = PatchPageRequestSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error: 'Invalid page update request',
        details: parsed.error.issues.map((i) => i.message),
      },
      400,
    );
  }

  const store = getPortfolioPageStore();
  let existing;
  try {
    existing = await store.getPageByIdForOwner(id, anonId);
  } catch (error) {
    console.error('open-portfolio: loading custom page for patch failed', error);
    return pageStorageUnavailableResponse();
  }
  if (!existing) return pageNotFoundResponse();

  let nextSpec: PageSpecV1;
  if (parsed.data.ops) {
    const resolvedOps = await resolveRawPatchOps(parsed.data.ops);
    if (!resolvedOps.ok) {
      return jsonNoStore(
        { error: 'Invalid page patch operations', details: resolvedOps.errors },
        400,
      );
    }
    const patched = applyPagePatchOps(existing.spec, resolvedOps.ops);
    if (!patched.ok) {
      return jsonNoStore({ error: 'Invalid page patch', details: patched.errors }, 400);
    }
    nextSpec = patched.spec;
  } else {
    const resolvedSpec = await resolveRawSpec(parsed.data.spec!);
    if (!resolvedSpec.ok) {
      return jsonNoStore(
        { error: 'Invalid page specification', details: resolvedSpec.errors },
        400,
      );
    }
    nextSpec = resolvedSpec.spec;
  }

  let updated;
  try {
    updated = await store.updatePageSpec(id, anonId, nextSpec);
  } catch (error) {
    console.error('open-portfolio: updating custom page failed', error);
    return pageStorageUnavailableResponse();
  }
  if (!updated) return pageNotFoundResponse();

  if (updated.visibility !== 'draft') {
    invalidatePortfolioPageCache(updated.slug);
  }

  return respondWithOptionalPreview(
    updated,
    flagParam(request, 'includePreview'),
    'resolving updated page preview',
  );
}

export async function DELETE(request: Request, context: PageRouteContext): Promise<Response> {
  const { id: rawId } = await context.params;
  const guarded = await guardOwnedPageMutation(request, rawId);
  if (!guarded.ok) return guarded.response;
  const { id, anonId } = guarded.ctx;

  const store = getPortfolioPageStore();
  let result;
  try {
    result = await store.deletePage(id, anonId);
  } catch (error) {
    console.error('open-portfolio: deleting custom page failed', error);
    return pageStorageUnavailableResponse();
  }
  if (!result.deleted) return pageNotFoundResponse();

  if (result.slug) {
    invalidatePortfolioPageCache(result.slug);
  }

  return jsonNoStore({ deleted: true }, 200);
}
