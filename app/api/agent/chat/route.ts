import { z } from 'zod';
import {
  AgentInputError,
  SessionAccessError,
  type AgentUIMessage,
} from '@/lib/agent-core';
import {
  applySetCookieHeaders,
  resolveRequestActor,
} from '@/lib/agent-identity';
import {
  assertSameOrigin,
  checkAgentRateLimit,
  extractClientIp,
} from '@/lib/agent-rate-limit';
import {
  getPortfolioAgentRuntime,
} from '@/lib/portfolio-agent/agent';
import {
  PortfolioPageContextSchema,
  scopeKeyForContext,
} from '@/lib/portfolio-agent/context';

export const maxDuration = 60;

const MAX_BODY_BYTES = 100_000;
const MAX_USER_TEXT_CHARS = 8_000;

const uiMessagePartSchema = z.object({ type: z.string() }).passthrough();

const uiMessageSchema = z.object({
  id: z.string().max(128),
  role: z.enum(['system', 'user', 'assistant']),
  parts: z.array(uiMessagePartSchema).max(60),
}).passthrough();

const chatRequestSchema = z
  .object({
    sessionId: z.string().trim().min(1).max(200).optional(),
    scopeKey: z.string().trim().min(1).max(200).optional(),
    message: z
      .union([
        z.string().trim().min(1).max(MAX_USER_TEXT_CHARS),
        z.object({ id: z.string().max(128).optional(), text: z.string().trim().min(1).max(MAX_USER_TEXT_CHARS) }),
      ])
      .optional(),
    messages: z.array(uiMessageSchema).min(1).max(100).optional(),
    pageContext: PortfolioPageContextSchema.optional(),
    model: z.string().trim().min(1).max(100).optional(),
  })
  .refine((data) => Boolean(data.message || data.messages?.length), {
    message: 'Either message or messages is required.',
  });

function extractLatestMessagesUserText(
  messages: ReadonlyArray<{ role: string; parts: ReadonlyArray<Record<string, unknown>> }> | undefined,
): string | null {
  if (!messages?.length) return null;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role !== 'user') continue;
    const text = messages[i].parts
      .filter((p) => p.type === 'text' && typeof p.text === 'string')
      .map((p) => String(p.text))
      .join('\n')
      .trim();
    if (text) return text;
  }
  return null;
}

export async function POST(request: Request): Promise<Response> {
  if (!assertSameOrigin(request)) {
    return Response.json(
      { error: 'Forbidden cross-origin request' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  if (!contentType.startsWith('application/json')) {
    return Response.json(
      { error: 'Content-Type must be application/json' },
      { status: 415, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredBytes = Number(contentLengthHeader);
    if (Number.isFinite(declaredBytes) && declaredBytes > MAX_BODY_BYTES) {
      return Response.json(
        { error: 'Request body too large' },
        { status: 413, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return Response.json(
      { error: 'Unable to read request body' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (Buffer.byteLength(rawText, 'utf8') > MAX_BODY_BYTES) {
    return Response.json(
      { error: 'Request body too large' },
      { status: 413, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const runtime = getPortfolioAgentRuntime();
  if (!runtime) {
    return Response.json(
      { error: 'AI provider is not configured' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = JSON.parse(rawText);
  } catch {
    return Response.json(
      { error: 'Invalid JSON request body' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const parsed = chatRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json(
      { error: 'Invalid chat request', details: parsed.error.issues.map((i) => i.message) },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // Close messages[] bypass: enforce the exact same 8,000-char ceiling on user input from messages[].
  const latestFromMessages = extractLatestMessagesUserText(parsed.data.messages);
  if (latestFromMessages && latestFromMessages.length > MAX_USER_TEXT_CHARS) {
    return Response.json(
      { error: `User message exceeds maximum length of ${MAX_USER_TEXT_CHARS} characters` },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // Lazy anonymous identity issuance happens strictly here on an actual chat turn.
  const resolved = await resolveRequestActor(request, { issueAnonIfMissing: true });
  if (!resolved.actor) {
    return Response.json(
      { error: 'Unable to establish actor identity' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const actorKey =
    resolved.actor.kind === 'authenticated'
      ? `u:${resolved.actor.userId}`
      : `a:${resolved.actor.anonId}`;
  const rateLimit = await checkAgentRateLimit({
    ip: extractClientIp(request),
    actorKey,
  });
  if (!rateLimit.allowed) {
    return applySetCookieHeaders(
      Response.json(
        { error: 'Too many requests. Please try again in a moment.' },
        {
          status: 429,
          headers: {
            'Cache-Control': 'no-store',
            'Retry-After': String(rateLimit.retryAfterSec),
          },
        },
      ),
      resolved.setCookieHeaders,
    );
  }

  const { sessionId, scopeKey, message, messages, pageContext, model } = parsed.data;
  const effectiveScopeKey = scopeKey ?? scopeKeyForContext(pageContext);

  try {
    const turn = await runtime.handleTurn(
      {
        actor: resolved.actor,
        sessionId,
        scopeKey: effectiveScopeKey,
        message,
        messages: messages as unknown as AgentUIMessage[] | undefined,
        pageContext,
        model,
        abortSignal: request.signal,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );

    return applySetCookieHeaders(turn.response, resolved.setCookieHeaders);
  } catch (error) {
    if (error instanceof AgentInputError) {
      return applySetCookieHeaders(
        Response.json({ error: error.message }, { status: 400, headers: { 'Cache-Control': 'no-store' } }),
        resolved.setCookieHeaders,
      );
    }
    if (error instanceof SessionAccessError) {
      return applySetCookieHeaders(
        Response.json({ error: 'Session not found' }, { status: 404, headers: { 'Cache-Control': 'no-store' } }),
        resolved.setCookieHeaders,
      );
    }
    throw error;
  }
}
