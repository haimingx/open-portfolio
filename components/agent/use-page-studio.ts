'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ActivePageDraftContext } from '@/lib/portfolio-agent/context';
import {
  fetchPageWithPreview,
  listSavedPages,
  patchPageOps,
  publishPageVisibility,
  restoreDeletedPage,
  softDeletePage,
  type PageStudioPageSummary,
} from '@/lib/portfolio-pages/client-api';
import type { PagePalette, PageVisibility } from '@/lib/portfolio-pages/constants';
import type { ResolvedPortfolioPageData } from '@/lib/portfolio-pages/resolved-types';
import type { PagePatchOp } from '@/lib/portfolio-pages/spec';

export type { PageStudioPageSummary };

export const UNDO_TOAST_DURATION_MS = 8_000;

export interface StudioPublishState {
  status: 'idle' | 'publishing' | 'error';
  message?: string;
}

export interface InlinePreviewEntry {
  page: PageStudioPageSummary | null;
  previewData: ResolvedPortfolioPageData | null;
  loading: boolean;
  error: string | null;
  archived?: boolean;
  publishing: boolean;
  publishError: string | null;
  restoring?: boolean;
}

const EMPTY_INLINE_ENTRY: InlinePreviewEntry = {
  page: null,
  previewData: null,
  loading: false,
  error: null,
  archived: false,
  publishing: false,
  publishError: null,
  restoring: false,
};

export interface FolioUndoToast {
  pageId: string;
  title: string;
  wasLive: boolean;
}

export interface UsePageStudioOptions {
  initialPage?: PageStudioPageSummary | null;
  initialPreviewData?: ResolvedPortfolioPageData | null;
  onActivePageDeleted?: () => void;
}

export function reorderBlockIds(
  blockIds: readonly string[],
  blockId: string,
  direction: 'up' | 'down',
): string[] | null {
  const index = blockIds.indexOf(blockId);
  if (index < 0) return null;
  const target = direction === 'up' ? index - 1 : index + 1;
  if (target < 0 || target >= blockIds.length) return null;
  const next = [...blockIds];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export function toActivePageDraftContext(
  page: PageStudioPageSummary,
): ActivePageDraftContext {
  return {
    pageId: page.id,
    slug: page.slug,
    revision: page.revision,
    visibility: page.visibility,
    title: page.spec.title,
    theme: {
      palette: page.spec.theme.palette,
      colorMode: page.spec.theme.colorMode,
    },
    wallets: page.spec.wallets.map((w) => ({
      id: w.id,
      address: w.address,
      ...(w.ensName !== undefined ? { ensName: w.ensName } : {}),
      ...(w.label ? { label: w.label } : {}),
    })),
    blocks: page.spec.blocks.map((b) => ({
      id: b.id,
      type: b.type,
      ...(b.title ? { title: b.title } : {}),
      ...('walletId' in b ? { walletId: b.walletId } : {}),
    })),
  };
}

export interface PageStudioController {
  activePageId: string | null;
  activePage: PageStudioPageSummary | null;
  previewData: ResolvedPortfolioPageData | null;
  studioLoading: boolean;
  studioSaving: boolean;
  studioSavedRecently: boolean;
  studioError: string | null;
  publishState: StudioPublishState;
  pagesList: PageStudioPageSummary[];
  loadingPages: boolean;
  pagesError: string | null;
  undoToast: FolioUndoToast | null;
  activePageDraft: ActivePageDraftContext | undefined;
  expandedInlineIds: Record<string, boolean>;
  inlinePreviews: Record<string, InlinePreviewEntry>;
  loadPage: (pageId: string) => Promise<void>;
  retryLoad: () => Promise<void>;
  clearStudioError: () => void;
  clearPublishNotice: () => void;
  dismissUndoToast: () => void;
  updateTitle: (title: string) => Promise<void>;
  updatePalette: (palette: PagePalette) => Promise<void>;
  moveBlock: (blockId: string, direction: 'up' | 'down') => Promise<void>;
  removeBlock: (blockId: string) => Promise<void>;
  publishPage: () => Promise<boolean>;
  unpublishPage: () => Promise<boolean>;
  publishPageById: (pageId: string) => Promise<boolean>;
  refreshPagesList: () => Promise<void>;
  deletePage: (pageId: string) => Promise<boolean>;
  restorePage: (pageId: string) => Promise<boolean>;
  toggleInlinePreview: (pageId: string) => void;
  expandInlinePreview: (pageId: string, options?: { forceRefresh?: boolean }) => void;
  fetchInlinePreview: (pageId: string, force?: boolean) => Promise<void>;
  getHydratedPage: (pageId: string) => PageStudioPageSummary | null;
}

export function usePageStudio(
  options: UsePageStudioOptions = {},
): PageStudioController {
  const initialPage = options.initialPage ?? null;
  const initialPreviewData = options.initialPreviewData ?? null;

  const [activePageId, setActivePageId] = useState<string | null>(initialPage?.id ?? null);
  const [activePage, setActivePage] = useState<PageStudioPageSummary | null>(initialPage);
  const [previewData, setPreviewData] = useState<ResolvedPortfolioPageData | null>(
    initialPreviewData,
  );
  const [studioLoading, setStudioLoading] = useState(false);
  const [studioSaving, setStudioSaving] = useState(false);
  const [studioSavedRecently, setStudioSavedRecently] = useState(false);
  const [studioError, setStudioError] = useState<string | null>(null);
  const [publishState, setPublishState] = useState<StudioPublishState>({ status: 'idle' });

  const [pagesList, setPagesList] = useState<PageStudioPageSummary[]>(
    initialPage ? [initialPage] : [],
  );
  const [deletedPages, setDeletedPages] = useState<Record<string, PageStudioPageSummary>>({});
  const [loadingPages, setLoadingPages] = useState(false);
  const [pagesError, setPagesError] = useState<string | null>(null);
  const [undoToast, setUndoToast] = useState<FolioUndoToast | null>(null);

  const [expandedInlineIds, setExpandedInlineIds] = useState<Record<string, boolean>>({});
  const [inlinePreviews, setInlinePreviews] = useState<Record<string, InlinePreviewEntry>>(() =>
    initialPage && initialPreviewData
      ? {
          [initialPage.id]: {
            ...EMPTY_INLINE_ENTRY,
            page: initialPage,
            previewData: initialPreviewData,
          },
        }
      : {},
  );

  const activeRef = useRef<{
    id: string | null;
    page: PageStudioPageSummary | null;
    previewData: ResolvedPortfolioPageData | null;
  }>({
    id: initialPage?.id ?? null,
    page: initialPage,
    previewData: initialPreviewData,
  });
  const pagesListRef = useRef<PageStudioPageSummary[]>(pagesList);
  const inlinePreviewsRef = useRef<Record<string, InlinePreviewEntry>>(inlinePreviews);
  const inlineSeqRef = useRef<Record<string, number>>({});
  const loadSeqRef = useRef(0);
  const mutateSeqRef = useRef(0);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onDeletedRef = useRef(options.onActivePageDeleted);

  useEffect(() => {
    onDeletedRef.current = options.onActivePageDeleted;
  }, [options.onActivePageDeleted]);

  useEffect(() => {
    pagesListRef.current = pagesList;
  }, [pagesList]);

  useEffect(() => {
    inlinePreviewsRef.current = inlinePreviews;
  }, [inlinePreviews]);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, []);

  const setActiveState = useCallback(
    (next: {
      id?: string | null;
      page?: PageStudioPageSummary | null;
      previewData?: ResolvedPortfolioPageData | null;
    }) => {
      if ('id' in next) {
        activeRef.current.id = next.id ?? null;
        setActivePageId(next.id ?? null);
      }
      if ('page' in next) {
        activeRef.current.page = next.page ?? null;
        setActivePage(next.page ?? null);
      }
      if ('previewData' in next) {
        activeRef.current.previewData = next.previewData ?? null;
        setPreviewData(next.previewData ?? null);
      }
    },
    [],
  );

  const patchInlineEntry = useCallback(
    (
      pageId: string,
      patch: Partial<InlinePreviewEntry>,
      options?: { onlyIfExists?: boolean; fallback?: Partial<InlinePreviewEntry> },
    ) => {
      setInlinePreviews((prev) => {
        const existing = prev[pageId];
        if (!existing && options?.onlyIfExists) return prev;
        return {
          ...prev,
          [pageId]: {
            ...EMPTY_INLINE_ENTRY,
            ...options?.fallback,
            ...existing,
            ...patch,
          },
        };
      });
    },
    [],
  );

  const flashSaved = useCallback(() => {
    setStudioSavedRecently(true);
    if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    savedTimerRef.current = setTimeout(() => setStudioSavedRecently(false), 1800);
  }, []);

  const dismissUndoToast = useCallback(() => {
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    setUndoToast(null);
  }, []);

  const showUndoToast = useCallback((toast: FolioUndoToast) => {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setUndoToast(toast);
    undoTimerRef.current = setTimeout(() => {
      undoTimerRef.current = null;
      setUndoToast(null);
    }, UNDO_TOAST_DURATION_MS);
  }, []);

  const syncPageIntoState = useCallback(
    (page: PageStudioPageSummary, nextPreview?: ResolvedPortfolioPageData | null) => {
      if (page.deletedAt) {
        setDeletedPages((prev) => ({ ...prev, [page.id]: page }));
        setPagesList((prev) => prev.filter((item) => item.id !== page.id));
      } else {
        setDeletedPages((prev) => {
          if (!prev[page.id]) return prev;
          const next = { ...prev };
          delete next[page.id];
          return next;
        });
        setPagesList((prev) => {
          const idx = prev.findIndex((item) => item.id === page.id);
          if (idx === -1) return [page, ...prev];
          const next = [...prev];
          next[idx] = page;
          return next;
        });
      }

      patchInlineEntry(
        page.id,
        {
          ...EMPTY_INLINE_ENTRY,
          page,
          ...(nextPreview !== undefined ? { previewData: nextPreview } : {}),
        },
        { onlyIfExists: !nextPreview },
      );
    },
    [patchInlineEntry],
  );

  const loadPage = useCallback(
    async (pageId: string) => {
      const trimmedId = pageId.trim();
      if (!trimmedId) return;

      const isDifferentPage = activeRef.current.id !== trimmedId;
      setActiveState(
        isDifferentPage
          ? { id: trimmedId, page: null, previewData: null }
          : { id: trimmedId },
      );
      setStudioError(null);
      setPublishState({ status: 'idle' });

      const seq = ++loadSeqRef.current;
      setStudioLoading(true);
      try {
        const res = await fetchPageWithPreview(trimmedId, {
          fallbackError: 'Unable to load portfolio folio preview.',
        });
        if (seq !== loadSeqRef.current) return;
        if (!res.ok) {
          setStudioError(res.error);
          return;
        }
        setActiveState({ page: res.data.page, previewData: res.data.previewData });
        syncPageIntoState(res.data.page, res.data.previewData);
      } finally {
        if (seq === loadSeqRef.current) {
          setStudioLoading(false);
        }
      }
    },
    [setActiveState, syncPageIntoState],
  );

  const fetchInlinePreview = useCallback(
    async (pageId: string, force = false) => {
      const trimmedId = pageId.trim();
      if (!trimmedId) return;
      const cached = inlinePreviewsRef.current[trimmedId];
      if (!force && (cached?.archived || (cached?.previewData && !cached.error && !cached.loading))) {
        return;
      }

      const seq = (inlineSeqRef.current[trimmedId] ?? 0) + 1;
      inlineSeqRef.current[trimmedId] = seq;
      patchInlineEntry(trimmedId, { loading: true, error: null, archived: false });

      // Owner-scoped includeDeleted=1 allows previewing soft-deleted folios cleanly inside chat history.
      const res = await fetchPageWithPreview(trimmedId, {
        includeDeleted: true,
        fallbackError: 'Unable to load folio preview.',
      });
      if (inlineSeqRef.current[trimmedId] !== seq) return;
      if (!res.ok) {
        patchInlineEntry(
          trimmedId,
          res.status === 404
            ? { loading: false, error: null, archived: true, restoring: false }
            : { loading: false, error: res.error, archived: false },
        );
        return;
      }
      syncPageIntoState(res.data.page, res.data.previewData);
      if (!res.data.page.deletedAt && activeRef.current.id === trimmedId) {
        setActiveState({ page: res.data.page, previewData: res.data.previewData });
      }
    },
    [patchInlineEntry, setActiveState, syncPageIntoState],
  );

  const toggleInlinePreview = useCallback(
    (pageId: string) => {
      const trimmedId = pageId.trim();
      if (!trimmedId) return;
      setExpandedInlineIds((prev) => {
        const nextOpen = !prev[trimmedId];
        if (nextOpen) {
          void fetchInlinePreview(trimmedId, false);
        }
        return { ...prev, [trimmedId]: nextOpen };
      });
    },
    [fetchInlinePreview],
  );

  const expandInlinePreview = useCallback(
    (pageId: string, opts?: { forceRefresh?: boolean }) => {
      const trimmedId = pageId.trim();
      if (!trimmedId) return;
      setExpandedInlineIds((prev) => ({ ...prev, [trimmedId]: true }));
      void fetchInlinePreview(trimmedId, Boolean(opts?.forceRefresh));
    },
    [fetchInlinePreview],
  );

  const retryLoad = useCallback(async () => {
    if (!activeRef.current.id) return;
    await loadPage(activeRef.current.id);
  }, [loadPage]);

  const applyOptimisticPatch = useCallback(
    async (
      ops: PagePatchOp[],
      optimistic: {
        page: PageStudioPageSummary;
        previewData: ResolvedPortfolioPageData | null;
      },
    ) => {
      const prevPage = activeRef.current.page;
      const prevPreview = activeRef.current.previewData;
      if (!prevPage) return;

      setActiveState({
        page: optimistic.page,
        ...(optimistic.previewData ? { previewData: optimistic.previewData } : {}),
      });
      setStudioError(null);

      const seq = ++mutateSeqRef.current;
      setStudioSaving(true);
      try {
        const res = await patchPageOps(prevPage.id, ops);
        if (seq !== mutateSeqRef.current) return;
        if (!res.ok) {
          setActiveState({ page: prevPage, previewData: prevPreview });
          setStudioError(res.error);
          return;
        }
        setActiveState({ page: res.data.page });
        syncPageIntoState(res.data.page, activeRef.current.previewData);
        flashSaved();
      } finally {
        if (seq === mutateSeqRef.current) {
          setStudioSaving(false);
        }
      }
    },
    [flashSaved, setActiveState, syncPageIntoState],
  );

  const updateTitle = useCallback(
    async (rawTitle: string) => {
      const current = activeRef.current.page;
      if (!current) return;
      const title = rawTitle.trim();
      if (!title || title === current.spec.title) return;

      const nextPage: PageStudioPageSummary = {
        ...current,
        title,
        spec: { ...current.spec, title },
      };
      const prevPreview = activeRef.current.previewData;
      const nextPreview = prevPreview
        ? { ...prevPreview, masthead: { ...prevPreview.masthead, title } }
        : null;

      await applyOptimisticPatch([{ op: 'set_meta', title }], {
        page: nextPage,
        previewData: nextPreview,
      });
    },
    [applyOptimisticPatch],
  );

  const updatePalette = useCallback(
    async (palette: PagePalette) => {
      const current = activeRef.current.page;
      if (!current || current.spec.theme.palette === palette) return;

      const nextPage: PageStudioPageSummary = {
        ...current,
        spec: { ...current.spec, theme: { ...current.spec.theme, palette } },
      };
      await applyOptimisticPatch([{ op: 'set_meta', theme: { palette } }], {
        page: nextPage,
        previewData: activeRef.current.previewData,
      });
    },
    [applyOptimisticPatch],
  );

  const moveBlock = useCallback(
    async (blockId: string, direction: 'up' | 'down') => {
      const current = activeRef.current.page;
      if (!current) return;
      const nextIds = reorderBlockIds(
        current.spec.blocks.map((b) => b.id),
        blockId,
        direction,
      );
      if (!nextIds) return;

      const specById = new Map(current.spec.blocks.map((b) => [b.id, b]));
      const nextSpecBlocks = nextIds
        .map((id) => specById.get(id))
        .filter((b): b is NonNullable<typeof b> => Boolean(b));
      const nextPage: PageStudioPageSummary = {
        ...current,
        spec: { ...current.spec, blocks: nextSpecBlocks },
      };

      const prevPreview = activeRef.current.previewData;
      let nextPreview = prevPreview;
      if (prevPreview) {
        const dataById = new Map(prevPreview.blocks.map((b) => [b.id, b]));
        const nextDataBlocks = nextIds
          .map((id) => dataById.get(id))
          .filter((b): b is NonNullable<typeof b> => Boolean(b));
        if (nextDataBlocks.length === prevPreview.blocks.length) {
          nextPreview = { ...prevPreview, blocks: nextDataBlocks };
        }
      }

      await applyOptimisticPatch([{ op: 'reorder_blocks', blockIds: nextIds }], {
        page: nextPage,
        previewData: nextPreview,
      });
    },
    [applyOptimisticPatch],
  );

  const removeBlock = useCallback(
    async (blockId: string) => {
      const current = activeRef.current.page;
      if (!current || current.spec.blocks.length <= 1) return;
      const nextSpecBlocks = current.spec.blocks.filter((b) => b.id !== blockId);
      if (nextSpecBlocks.length === current.spec.blocks.length) return;

      const nextPage: PageStudioPageSummary = {
        ...current,
        spec: { ...current.spec, blocks: nextSpecBlocks },
      };
      const prevPreview = activeRef.current.previewData;
      const nextPreview = prevPreview
        ? { ...prevPreview, blocks: prevPreview.blocks.filter((b) => b.id !== blockId) }
        : null;

      await applyOptimisticPatch([{ op: 'remove_block', blockId }], {
        page: nextPage,
        previewData: nextPreview,
      });
    },
    [applyOptimisticPatch],
  );

  const updateVisibility = useCallback(
    async (
      pageId: string,
      targetVisibility: PageVisibility,
      target: 'studio' | 'inline',
    ): Promise<boolean> => {
      const trimmedId = pageId.trim();
      if (!trimmedId) return false;

      if (target === 'studio') {
        setPublishState({ status: 'publishing' });
        setStudioError(null);
      } else {
        patchInlineEntry(
          trimmedId,
          { publishing: true, publishError: null },
          {
            fallback:
              activeRef.current.page?.id === trimmedId
                ? { page: activeRef.current.page, previewData: activeRef.current.previewData }
                : undefined,
          },
        );
      }

      const res = await publishPageVisibility(
        trimmedId,
        targetVisibility,
        target === 'studio'
          ? 'Unable to update folio visibility right now.'
          : 'Unable to publish folio right now.',
      );

      if (!res.ok) {
        if (target === 'studio') {
          setPublishState({ status: 'error', message: res.error });
        } else {
          patchInlineEntry(trimmedId, { publishing: false, publishError: res.error });
        }
        return false;
      }

      const existingPage =
        (activeRef.current.page?.id === trimmedId ? activeRef.current.page : null) ??
        inlinePreviewsRef.current[trimmedId]?.page ??
        pagesListRef.current.find((p) => p.id === trimmedId) ??
        null;

      if (existingPage) {
        const nextPage: PageStudioPageSummary = {
          ...existingPage,
          slug: res.data.slug,
          visibility: res.data.visibility,
          publishedAt: res.data.publishedAt,
          expiresAt: res.data.expiresAt,
          revision: res.data.revision,
        };
        if (activeRef.current.page?.id === trimmedId) {
          setActiveState({ page: nextPage });
        }
        syncPageIntoState(
          nextPage,
          target === 'studio' ? activeRef.current.previewData : undefined,
        );
      } else if (target === 'inline') {
        patchInlineEntry(trimmedId, { publishing: false, publishError: null });
      }

      if (target === 'studio') {
        setPublishState({ status: 'idle' });
      }
      return true;
    },
    [patchInlineEntry, setActiveState, syncPageIntoState],
  );

  const publishPage = useCallback(async (): Promise<boolean> => {
    const current = activeRef.current.page;
    if (!current) return false;
    const targetVisibility: PageVisibility =
      current.visibility === 'public' ? 'public' : 'unlisted';
    return updateVisibility(current.id, targetVisibility, 'studio');
  }, [updateVisibility]);

  const unpublishPage = useCallback(async (): Promise<boolean> => {
    const current = activeRef.current.page;
    if (!current) return false;
    return updateVisibility(current.id, 'draft', 'studio');
  }, [updateVisibility]);

  const publishPageById = useCallback(
    async (pageId: string): Promise<boolean> => updateVisibility(pageId, 'unlisted', 'inline'),
    [updateVisibility],
  );

  const refreshPagesList = useCallback(async () => {
    const hasExisting = pagesListRef.current.length > 0;
    if (!hasExisting) setLoadingPages(true);
    setPagesError(null);
    try {
      const res = await listSavedPages(20);
      if (!res.ok) {
        if (!hasExisting) setPagesError(res.error);
        return;
      }
      setPagesList(res.data.pages ?? []);
    } finally {
      setLoadingPages(false);
    }
  }, []);

  const deletePage = useCallback(
    async (pageId: string): Promise<boolean> => {
      const target =
        pagesListRef.current.find((p) => p.id === pageId) ??
        (activeRef.current.page?.id === pageId ? activeRef.current.page : null) ??
        inlinePreviewsRef.current[pageId]?.page ??
        null;

      if (!(await softDeletePage(pageId))) return false;

      const nowIso = new Date().toISOString();
      setPagesList((prev) => prev.filter((p) => p.id !== pageId));

      if (target) {
        const softDeleted: PageStudioPageSummary = {
          ...target,
          deletedAt: nowIso,
          updatedAt: nowIso,
        };
        setDeletedPages((prev) => ({ ...prev, [pageId]: softDeleted }));
        // Keep previewData intact so inline chat previews continue rendering cleanly with Removed + Restore state.
        patchInlineEntry(
          pageId,
          { page: softDeleted, error: null, archived: false, publishError: null },
          { onlyIfExists: true },
        );
        showUndoToast({
          pageId,
          title: target.title || target.spec.title || 'Untitled Folio',
          wasLive: target.visibility !== 'draft',
        });
      } else {
        showUndoToast({ pageId, title: 'Folio', wasLive: false });
      }

      if (activeRef.current.id === pageId) {
        setActiveState({ id: null, page: null, previewData: null });
        setStudioError(null);
        setPublishState({ status: 'idle' });
        onDeletedRef.current?.();
      }
      return true;
    },
    [patchInlineEntry, setActiveState, showUndoToast],
  );

  const restorePage = useCallback(
    async (pageId: string): Promise<boolean> => {
      const trimmedId = pageId.trim();
      if (!trimmedId) return false;

      patchInlineEntry(trimmedId, { restoring: true, error: null }, { onlyIfExists: true });

      const res = await restoreDeletedPage(trimmedId);
      if (!res.ok) {
        patchInlineEntry(
          trimmedId,
          { restoring: false, ...(res.status === 404 ? { archived: true, error: null } : {}) },
          { onlyIfExists: true },
        );
        return false;
      }

      syncPageIntoState({ ...res.data.page, deletedAt: null });
      setUndoToast((prev) => {
        if (prev?.pageId === trimmedId) {
          if (undoTimerRef.current) {
            clearTimeout(undoTimerRef.current);
            undoTimerRef.current = null;
          }
          return null;
        }
        return prev;
      });
      return true;
    },
    [patchInlineEntry, syncPageIntoState],
  );

  const getHydratedPage = useCallback(
    (pageId: string): PageStudioPageSummary | null => {
      if (activePage && activePage.id === pageId) return activePage;
      const deleted = deletedPages[pageId];
      if (deleted) return deleted;
      const cached = inlinePreviews[pageId]?.page;
      if (cached) return cached;
      return pagesList.find((p) => p.id === pageId) ?? null;
    },
    [activePage, deletedPages, inlinePreviews, pagesList],
  );

  const clearStudioError = useCallback(() => setStudioError(null), []);
  const clearPublishNotice = useCallback(() => setPublishState({ status: 'idle' }), []);

  const activePageDraft = useMemo<ActivePageDraftContext | undefined>(
    () => (activePage && !activePage.deletedAt ? toActivePageDraftContext(activePage) : undefined),
    [activePage],
  );

  return {
    activePageId,
    activePage,
    previewData,
    studioLoading,
    studioSaving,
    studioSavedRecently,
    studioError,
    publishState,
    pagesList,
    loadingPages,
    pagesError,
    undoToast,
    activePageDraft,
    expandedInlineIds,
    inlinePreviews,
    loadPage,
    retryLoad,
    clearStudioError,
    clearPublishNotice,
    dismissUndoToast,
    updateTitle,
    updatePalette,
    moveBlock,
    removeBlock,
    publishPage,
    unpublishPage,
    publishPageById,
    refreshPagesList,
    deletePage,
    restorePage,
    toggleInlinePreview,
    expandInlinePreview,
    fetchInlinePreview,
    getHydratedPage,
  };
}
