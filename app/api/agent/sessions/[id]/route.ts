import { SessionAccessError } from '@/lib/agent-core';
import {
  applySetCookieHeaders,
  getSessionStore,
  resolveRequestActor,
} from '@/lib/agent-identity';
import {
  assertSameOrigin,
  checkSessionRateLimit,
  extractClientIp,
} from '@/lib/agent-rate-limit';

interface SessionRouteContext {
  params: Promise<{ id: string }>;
}

function notFoundResponse(setCookieHeaders: readonly string[] = []): Response {
  const response = Response.json(
    { error: 'Session not found' },
    { status: 404, headers: { 'Cache-Control': 'no-store' } },
  );
  return applySetCookieHeaders(response, setCookieHeaders);
}

function rateLimitedResponse(retryAfterSec: number): Response {
  return Response.json(
    { error: 'Too many requests. Please try again in a moment.' },
    {
      status: 429,
      headers: {
        'Cache-Control': 'no-store',
        'Retry-After': String(retryAfterSec),
      },
    },
  );
}

function storageUnavailableResponse(setCookieHeaders: readonly string[] = []): Response {
  return applySetCookieHeaders(
    Response.json(
      { error: 'Session storage is temporarily unavailable.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    ),
    setCookieHeaders,
  );
}

export async function GET(request: Request, context: SessionRouteContext): Promise<Response> {
  const rateLimit = await checkSessionRateLimit({ ip: extractClientIp(request) });
  if (!rateLimit.allowed) {
    return rateLimitedResponse(rateLimit.retryAfterSec);
  }

  const { id } = await context.params;
  if (!id?.trim()) return notFoundResponse();

  const resolved = await resolveRequestActor(request, { issueAnonIfMissing: false });
  if (!resolved.actor) {
    return notFoundResponse(resolved.setCookieHeaders);
  }

  const store = getSessionStore();
  let result;
  try {
    result = await store.getSessionWithMessages(id, resolved.actor);
  } catch (error) {
    console.error('open-portfolio: loading session failed', error);
    return storageUnavailableResponse(resolved.setCookieHeaders);
  }
  if (!result) {
    return notFoundResponse(resolved.setCookieHeaders);
  }

  const response = Response.json(result, {
    headers: { 'Cache-Control': 'no-store' },
  });
  return applySetCookieHeaders(response, resolved.setCookieHeaders);
}

export async function DELETE(request: Request, context: SessionRouteContext): Promise<Response> {
  if (!assertSameOrigin(request)) {
    return Response.json(
      { error: 'Forbidden cross-origin request' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const rateLimit = await checkSessionRateLimit({ ip: extractClientIp(request) });
  if (!rateLimit.allowed) {
    return rateLimitedResponse(rateLimit.retryAfterSec);
  }

  const { id } = await context.params;
  if (!id?.trim()) return notFoundResponse();

  const resolved = await resolveRequestActor(request, { issueAnonIfMissing: false });
  if (!resolved.actor) {
    return notFoundResponse(resolved.setCookieHeaders);
  }

  const store = getSessionStore();
  try {
    await store.deleteSession(id, resolved.actor);
  } catch (error) {
    // Return 404 for both missing and unauthorized sessions to avoid leaking existence.
    if (error instanceof SessionAccessError) {
      return notFoundResponse(resolved.setCookieHeaders);
    }
    console.error('open-portfolio: deleting session failed', error);
    return storageUnavailableResponse(resolved.setCookieHeaders);
  }

  const response = Response.json(
    { deleted: true },
    { headers: { 'Cache-Control': 'no-store' } },
  );
  return applySetCookieHeaders(response, resolved.setCookieHeaders);
}
