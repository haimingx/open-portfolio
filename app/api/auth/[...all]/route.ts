import { toNextJsHandler } from 'better-auth/next-js';
import { getAuth } from '@/lib/auth';

function notConfiguredResponse(): Response {
  return Response.json(
    { error: 'Auth is not configured' },
    { status: 503, headers: { 'Cache-Control': 'no-store' } },
  );
}

async function handle(request: Request, method: 'GET' | 'POST'): Promise<Response> {
  const auth = getAuth();
  if (!auth) return notConfiguredResponse();
  const handlers = toNextJsHandler(auth);
  return handlers[method](request);
}

export async function GET(request: Request): Promise<Response> {
  return handle(request, 'GET');
}

export async function POST(request: Request): Promise<Response> {
  return handle(request, 'POST');
}
