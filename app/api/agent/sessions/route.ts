import { z } from 'zod';
import {
  applySetCookieHeaders,
  getSessionStore,
  resolveRequestActor,
} from '@/lib/agent-identity';

const listQuerySchema = z.object({
  scopeKey: z.string().trim().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  cursor: z.string().trim().min(1).max(200).optional(),
});

export async function GET(request: Request): Promise<Response> {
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
  const sessions = await store.listSessions(resolved.actor, {
    scopeKey: parsed.data.scopeKey,
    limit: parsed.data.limit ?? 30,
    cursor: parsed.data.cursor,
  });

  const response = Response.json(
    { sessions },
    { headers: { 'Cache-Control': 'no-store' } },
  );
  return applySetCookieHeaders(response, resolved.setCookieHeaders);
}
