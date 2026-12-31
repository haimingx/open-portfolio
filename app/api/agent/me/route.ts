import { applySetCookieHeaders, resolveRequestActor } from '@/lib/agent-identity';
import { getAuthCapabilities } from '@/lib/auth';

export async function GET(request: Request): Promise<Response> {
  const capabilities = getAuthCapabilities();
  const resolved = await resolveRequestActor(request, { issueAnonIfMissing: false });

  const actorSummary =
    resolved.actor?.kind === 'authenticated'
      ? {
          kind: 'authenticated' as const,
          authenticated: true,
          user: resolved.user,
        }
      : resolved.actor?.kind === 'anonymous'
        ? {
            kind: 'anonymous' as const,
            authenticated: false,
          }
        : {
            kind: 'none' as const,
            authenticated: false,
          };

  const response = Response.json(
    {
      actor: actorSummary,
      ...capabilities,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );

  return applySetCookieHeaders(response, resolved.setCookieHeaders);
}
