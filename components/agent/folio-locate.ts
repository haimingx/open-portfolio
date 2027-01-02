export interface FolioLocateTarget {
  id: string;
  slug: string;
  sourceSessionId: string | null;
}

export type FolioClickResolution =
  | { kind: 'navigate-in-place'; slug: string }
  | { kind: 'locate-same-session'; pageId: string; slug: string }
  | { kind: 'switch-and-locate'; pageId: string; slug: string; sessionId: string }
  | { kind: 'open-new-tab'; slug: string };

/**
 * Pure state resolution for clicking a Folio row under Scheme A Dual-Entry Navigation:
 * - On `/folio/[slug]/edit`: switch edited Folio in-place via router.
 * - On `/chat*` or docked wallet drawers: locate the Folio card in its originating session
 *   (in-place if already active, or switch sessions first), falling back to opening `/folio/[slug]/edit`
 *   in a new tab when no `sourceSessionId` exists.
 */
export function resolveFolioRowClick(params: {
  page: FolioLocateTarget;
  isStudioRoute: boolean;
  activeSessionId: string | null | undefined;
}): FolioClickResolution {
  if (params.isStudioRoute) {
    return { kind: 'navigate-in-place', slug: params.page.slug };
  }
  const sourceSessionId = params.page.sourceSessionId?.trim() || null;
  if (!sourceSessionId) {
    return { kind: 'open-new-tab', slug: params.page.slug };
  }
  if (params.activeSessionId && params.activeSessionId === sourceSessionId) {
    return { kind: 'locate-same-session', pageId: params.page.id, slug: params.page.slug };
  }
  return {
    kind: 'switch-and-locate',
    pageId: params.page.id,
    slug: params.page.slug,
    sessionId: sourceSessionId,
  };
}

export function findLatestFolioCardElement(
  container: ParentNode | null,
  pageId: string,
): HTMLElement | null {
  if (!container || !pageId) return null;
  const escaped =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(pageId)
      : pageId.replace(/["\\]/g, '\\$&');
  const matches = container.querySelectorAll<HTMLElement>(`[data-folio-card-id="${escaped}"]`);
  return matches.length > 0 ? matches[matches.length - 1] : null;
}

export function folioEditPath(slug: string): string {
  return `/folio/${encodeURIComponent(slug)}/edit`;
}
