import { z } from 'zod';
import {
  applySetCookieHeaders,
  getSessionStore,
  resolveRequestActor,
} from '@/lib/agent-identity';
import { checkSessionRateLimit, extractClientIp } from '@/lib/agent-rate-limit';

const listQuerySchema = z.object({
  scopeKey: z.string().trim().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  cursor: z.string().trim().min(1).max(200).optional(),
});

export async function GET(request: Request): Promise<Response> {
  const rateLimit = await checkSessionRateLimit({ ip: extractClientIp(request) });
  if (!rateLimit.allowed) {
    return Response.json(
      { error: 'Too many requests. Please try again in a moment.' },
      {
        status: 429,
        headers: {
          'Cache-Control': 'no-store',
          'Retry-After': String(rateLimit.retryAfterSec),
        },
      },
    );
  }

  const url = new URL(request.url);
  const parsed = listQuerySchema.safeParse({
    scopeKey: url.searchParams.get('scopeKey') ?? undefined,
    limit: url.searchParams.get('limit') ?? undefined,
    cursor: url.searchParams.get('cursor') ?? undefined,
  });

  if (!parsed.success) {
    return Response.json(
      { error: 'Invalid query parameters' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // Lazy creation red line: never issue an anonymous cookie or hit the DB for cookieless GET.
  const resolved = await resolveRequestActor(request, { issueAnonIfMissing: false });
  if (!resolved.actor) {
    return Response.json(
      { sessions: [] },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const store = getSessionStore();
  let sessions;
  try {
    sessions = await store.listSessions(resolved.actor, {
      scopeKey: parsed.data.scopeKey,
      limit: parsed.data.limit ?? 30,
      cursor: parsed.data.cursor,
    });
  } catch (error) {
    console.error('open-portfolio: listing sessions failed', error);
    return applySetCookieHeaders(
      Response.json(
        { error: 'Session storage is temporarily unavailable.' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      ),
      resolved.setCookieHeaders,
    );
  }

  const response = Response.json(
    { sessions },
    { headers: { 'Cache-Control': 'no-store' } },
  );
  return applySetCookieHeaders(response, resolved.setCookieHeaders);
}
