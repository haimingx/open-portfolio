import { SessionAccessError } from '@/lib/agent-core';
import {
  applySetCookieHeaders,
  getSessionStore,
  resolveRequestActor,
} from '@/lib/agent-identity';
import { assertSameOrigin } from '@/lib/agent-rate-limit';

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

export async function GET(request: Request, context: SessionRouteContext): Promise<Response> {
  const { id } = await context.params;
  if (!id?.trim()) return notFoundResponse();

  const resolved = await resolveRequestActor(request, { issueAnonIfMissing: false });
  if (!resolved.actor) {
    return notFoundResponse(resolved.setCookieHeaders);
  }

  const store = getSessionStore();
  const result = await store.getSessionWithMessages(id, resolved.actor);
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
    throw error;
  }

  const response = Response.json(
    { deleted: true },
    { headers: { 'Cache-Control': 'no-store' } },
  );
  return applySetCookieHeaders(response, resolved.setCookieHeaders);
}
