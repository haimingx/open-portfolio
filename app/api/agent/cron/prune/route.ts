import { createHash, timingSafeEqual } from 'node:crypto';
import { getSessionStore } from '@/lib/agent-identity';
import { isDatabaseConfigured } from '@/lib/db';
import { getPortfolioPageStore, isMissingRelationError } from '@/lib/portfolio-pages/store';

const ANONYMOUS_SESSION_RETENTION_DAYS = 30;

interface PrunableSessionStore {
  pruneExpiredAnonymousSessions(olderThanDays: number): Promise<{ deletedCount: number }>;
}

function isPrunableStore(store: unknown): store is PrunableSessionStore {
  return (
    Boolean(store) &&
    typeof (store as PrunableSessionStore).pruneExpiredAnonymousSessions === 'function'
  );
}

function isAuthorizedCronRequest(request: Request, expectedSecret: string | undefined): boolean {
  const secret = expectedSecret?.trim();
  if (!secret) return false;
  const authHeader = request.headers.get('authorization')?.trim() ?? '';
  if (!authHeader.startsWith('Bearer ')) return false;
  const provided = authHeader.slice('Bearer '.length).trim();
  if (!provided) return false;

  // Constant-time digest comparison avoids timing and length side channels.
  const expectedDigest = createHash('sha256').update(secret).digest();
  const providedDigest = createHash('sha256').update(provided).digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

export async function GET(request: Request): Promise<Response> {
  if (!isAuthorizedCronRequest(request, process.env.CRON_SECRET)) {
    return Response.json(
      { error: 'Unauthorized' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (!isDatabaseConfigured()) {
    return Response.json(
      { ok: true, skipped: 'database-not-configured', prunedCount: 0, prunedPagesCount: 0 },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const store = getSessionStore();
  if (!isPrunableStore(store)) {
    return Response.json(
      { ok: true, skipped: 'store-not-prunable', prunedCount: 0, prunedPagesCount: 0 },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    const { deletedCount } = await store.pruneExpiredAnonymousSessions(
      ANONYMOUS_SESSION_RETENTION_DAYS,
    );

    let prunedPagesCount = 0;
    try {
      const pageStore = getPortfolioPageStore();
      const pageResult = await pageStore.pruneExpiredAnonymousPages();
      prunedPagesCount = pageResult.deletedCount;
    } catch (pageError) {
      // Allow daily session pruning to succeed cleanly even if portfolio_pages is not yet migrated.
      if (!isMissingRelationError(pageError)) {
        throw pageError;
      }
    }

    return Response.json(
      { ok: true, prunedCount: deletedCount, prunedPagesCount },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    console.error('open-portfolio: pruning expired anonymous sessions failed', error);
    return Response.json(
      { error: 'Session storage is temporarily unavailable.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
