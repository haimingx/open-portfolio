import 'server-only';

import { revalidatePath, revalidateTag } from 'next/cache';
import { cache } from 'react';
import { isDatabaseConfigured } from '@/lib/db';
import {
  getPortfolioPageStore,
  hasPortfolioPageStoreOverrideForTesting,
  isMissingRelationError,
  PAGE_SLUG_RE,
  type PortfolioPageRecord,
} from './store';

export function pageCacheTag(slug: string): string {
  return `portfolio-page:${slug}`;
}

export function invalidatePortfolioPageCache(slug: string): void {
  try {
    revalidateTag(pageCacheTag(slug), { expire: 0 });
    revalidatePath(`/p/${slug}`);
  } catch {
    // Route unit tests invoke handlers outside a Next.js request store; safe to ignore there.
  }
}

/**
 * Loads a published, non-expired custom portfolio page by slug, deduplicated per request via React cache().
 * Returns null cleanly when slug format is invalid, Postgres is unconfigured, or the table is not yet migrated.
 */
export const loadPublicPageBySlug = cache(
  async (slug: string): Promise<PortfolioPageRecord | null> => {
    const normalized = slug.trim().toLowerCase();
    if (!PAGE_SLUG_RE.test(normalized)) {
      return null;
    }

    if (!hasPortfolioPageStoreOverrideForTesting() && !isDatabaseConfigured()) {
      return null;
    }

    try {
      return await getPortfolioPageStore().getPublicPageBySlug(normalized);
    } catch (error) {
      if (isMissingRelationError(error)) {
        return null;
      }
      throw error;
    }
  },
);
