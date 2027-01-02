// Stateless client-side REST wrappers for /api/pages/*.
// Pure fetch helpers with zero zod, server-only, or React dependencies.

import type { PageVisibility } from './constants';
import type { ResolvedPortfolioPageData } from './resolved-types';
import type { PagePatchOp, PageSpecV1 } from './spec';

export interface PageStudioPageSummary {
  id: string;
  slug: string;
  sourceSessionId: string | null;
  title: string;
  visibility: PageVisibility;
  primaryAddress: string;
  walletAddresses: string[];
  specVersion: number;
  spec: PageSpecV1;
  revision: number;
  isTemplate: boolean;
  publishedAt: string | null;
  expiresAt: string | null;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PageVisibilityResponse {
  slug: string;
  visibility: PageVisibility;
  publishedAt: string | null;
  expiresAt: string | null;
  revision: number;
}

export type PageApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string };

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body.error === 'string' && body.error.trim()) {
      return body.error.trim();
    }
  } catch {
    // Ignore unparseable response body.
  }
  return fallback;
}

async function requestPageApi<T>(
  url: string,
  init: RequestInit,
  fallbackError: string | ((status: number) => string),
): Promise<PageApiResult<T>> {
  try {
    const res = await fetch(url, init);
    if (!res.ok) {
      const fallback =
        typeof fallbackError === 'function' ? fallbackError(res.status) : fallbackError;
      return {
        ok: false,
        status: res.status,
        error: await readErrorMessage(res, fallback),
      };
    }
    const data = (await res.json()) as T;
    return { ok: true, data };
  } catch {
    const fallback = typeof fallbackError === 'function' ? fallbackError(0) : fallbackError;
    return { ok: false, status: 0, error: fallback };
  }
}

export function fetchPageWithPreview(
  pageId: string,
  options: { includeDeleted?: boolean; fallbackError: string },
) {
  const qs = options.includeDeleted ? 'includePreview=1&includeDeleted=1' : 'includePreview=1';
  return requestPageApi<{
    page: PageStudioPageSummary;
    previewData: ResolvedPortfolioPageData;
  }>(`/api/pages/${encodeURIComponent(pageId)}?${qs}`, { cache: 'no-store' }, options.fallbackError);
}

export function patchPageOps(pageId: string, ops: PagePatchOp[]) {
  return requestPageApi<{ page: PageStudioPageSummary }>(
    `/api/pages/${encodeURIComponent(pageId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ops }),
    },
    'Could not save folio changes.',
  );
}

export function publishPageVisibility(
  pageId: string,
  visibility: PageVisibility,
  fallbackError: string,
) {
  return requestPageApi<PageVisibilityResponse>(
    `/api/pages/${encodeURIComponent(pageId)}/publish`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visibility }),
    },
    (status) =>
      status === 503
        ? 'Connect Postgres (DATABASE_URL) to publish durable share links.'
        : fallbackError,
  );
}

export function listSavedPages(limit = 20) {
  return requestPageApi<{ pages?: PageStudioPageSummary[] }>(
    `/api/pages?limit=${limit}`,
    { cache: 'no-store' },
    'Could not load saved folios.',
  );
}

export async function softDeletePage(pageId: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/pages/${encodeURIComponent(pageId)}`, { method: 'DELETE' });
    return res.ok;
  } catch {
    return false;
  }
}

export function restoreDeletedPage(pageId: string) {
  return requestPageApi<{ page: PageStudioPageSummary }>(
    `/api/pages/${encodeURIComponent(pageId)}/restore`,
    { method: 'POST' },
    'Unable to restore folio right now.',
  );
}
