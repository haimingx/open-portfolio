import { z } from 'zod';
import { resolveAnonymousPageActor } from '@/lib/agent-identity';
import {
  assertSameOrigin,
  checkPageMutationRateLimit,
  checkSessionRateLimit,
  extractClientIp,
} from '@/lib/agent-rate-limit';
import {
  CreatePageRequestSchema,
  jsonNoStore,
  pageRateLimitedResponse,
  pageStorageUnavailableResponse,
  readPageJsonBody,
  resolveRawSpec,
  resolveWalletInputs,
  serializePortfolioPage,
} from '@/lib/portfolio-pages/api-helpers';
import type { PageSpecV1 } from '@/lib/portfolio-pages/spec';
import {
  getPortfolioPageStore,
  PortfolioPageLimitError,
} from '@/lib/portfolio-pages/store';
import { buildPageFromTemplate } from '@/lib/portfolio-pages/templates';

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

export async function GET(request: Request): Promise<Response> {
  const rateLimit = await checkSessionRateLimit({ ip: extractClientIp(request) });
  if (!rateLimit.allowed) {
    return pageRateLimitedResponse(rateLimit.retryAfterSec);
  }

  const url = new URL(request.url);
  const parsed = listQuerySchema.safeParse({
    limit: url.searchParams.get('limit') ?? undefined,
  });
  if (!parsed.success) {
    return jsonNoStore({ error: 'Invalid query parameters' }, 400);
  }

  // Lazy issuance red line: never mint an anonymous cookie or hit storage on cookieless GET.
  const actor = resolveAnonymousPageActor(request, { issueAnonIfMissing: false });
  if (!actor.anonId) {
    return jsonNoStore({ pages: [] }, 200);
  }

  const store = getPortfolioPageStore();
  try {
    const pages = await store.listPagesByOwner(actor.anonId, {
      limit: parsed.data.limit ?? 20,
    });
    return jsonNoStore({ pages: pages.map(serializePortfolioPage) }, 200);
  } catch (error) {
    console.error('open-portfolio: listing custom pages failed', error);
    return pageStorageUnavailableResponse();
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!assertSameOrigin(request)) {
    return jsonNoStore({ error: 'Forbidden cross-origin request' }, 403);
  }

  const bodyResult = await readPageJsonBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const parsed = CreatePageRequestSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error: 'Invalid page creation request',
        details: parsed.error.issues.map((i) => i.message),
      },
      400,
    );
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

  let spec: PageSpecV1;
  if (parsed.data.spec) {
    const resolvedSpec = await resolveRawSpec(parsed.data.spec);
    if (!resolvedSpec.ok) {
      return jsonNoStore(
        { error: 'Invalid page specification', details: resolvedSpec.errors },
        400,
        { setCookieHeaders: actor.setCookieHeaders },
      );
    }
    spec = resolvedSpec.spec;
  } else {
    const walletResult = await resolveWalletInputs(parsed.data.wallets ?? []);
    if (!walletResult.ok) {
      return jsonNoStore({ error: walletResult.error }, 400, {
        setCookieHeaders: actor.setCookieHeaders,
      });
    }
    try {
      spec = buildPageFromTemplate({
        templateId: parsed.data.templateId!,
        wallets: walletResult.wallets,
        title: parsed.data.title,
        subtitle: parsed.data.subtitle,
        narrativeMarkdown: parsed.data.narrativeMarkdown,
        theme: parsed.data.theme,
      });
    } catch (error) {
      return jsonNoStore(
        { error: error instanceof Error ? error.message : 'Unable to build template page' },
        400,
        { setCookieHeaders: actor.setCookieHeaders },
      );
    }
  }

  const store = getPortfolioPageStore();
  try {
    const created = await store.createPage({
      ownerAnonId: actor.anonId,
      spec,
      sourceSessionId: parsed.data.sourceSessionId ?? null,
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
    console.error('open-portfolio: creating custom page failed', error);
    return pageStorageUnavailableResponse(actor.setCookieHeaders);
  }
}
