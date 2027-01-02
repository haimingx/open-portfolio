'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

/** Distance from the bottom edge within which downward scrolling re-pins to live output. */
export const PIN_THRESHOLD_PX = 36;

/** Distance from the bottom edge beyond which the jump-to-bottom button appears while unpinned. */
export const JUMP_BUTTON_THRESHOLD_PX = 64;

/** Minimum downward finger travel (px) to treat a vertical touch gesture as upward scroll intent. */
export const TOUCH_UPWARD_INTENT_PX = 2;

const SMOOTH_SCROLL_SETTLE_MS = 450;

export interface VerticalScrollMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

export interface ScrollableElement extends VerticalScrollMetrics {
  scrollTo?: (options: { top: number; behavior?: ScrollBehavior }) => void;
}

export function getDistanceFromBottom(metrics: VerticalScrollMetrics): number {
  return Math.max(0, metrics.scrollHeight - metrics.clientHeight - metrics.scrollTop);
}

export function canScrollVertically(metrics: VerticalScrollMetrics): boolean {
  return metrics.scrollHeight > metrics.clientHeight + 1;
}

function defaultPrefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export interface StickToBottomControllerOptions {
  getElement: () => ScrollableElement | null;
  prefersReducedMotion?: () => boolean;
  shouldFollowResize?: () => boolean;
  onShowJumpChange?: (show: boolean) => void;
  pinThresholdPx?: number;
  jumpButtonThresholdPx?: number;
}

export interface StickToBottomController {
  isPinned(): boolean;
  showJumpToBottom(): boolean;
  handleScroll(): void;
  handleWheel(deltaX: number, deltaY: number): void;
  handleTouchStart(clientX: number, clientY: number): void;
  handleTouchMove(clientX: number, clientY: number): void;
  handleTouchEnd(): void;
  handleContentResize(): void;
  scrollToBottom(options?: { behavior?: ScrollBehavior }): void;
  pinToBottom(): void;
  unpin(): void;
  resetSyncFromDom(): void;
  dispose(): void;
}

/**
 * Pure, framework-agnostic state machine for non-hijacking stick-to-bottom scrolling:
 * - Follows dynamic content growth only while pinned.
 * - Unpins immediately on upward wheel, downward finger drag (scrolling content up),
 *   or upward scroll movement past the pin threshold, never snapping back during streaming.
 * - Re-pins when scrolling downward back within the pin threshold or via explicit jump/reset.
 */
export function createStickToBottomController(
  options: StickToBottomControllerOptions,
): StickToBottomController {
  const {
    getElement,
    prefersReducedMotion = defaultPrefersReducedMotion,
    shouldFollowResize = () => true,
    onShowJumpChange,
    pinThresholdPx = PIN_THRESHOLD_PX,
    jumpButtonThresholdPx = JUMP_BUTTON_THRESHOLD_PX,
  } = options;

  let pinned = true;
  let showJump = false;
  let lastScrollTop = 0;
  let smoothScrolling = false;
  let smoothTimer: ReturnType<typeof setTimeout> | null = null;
  let touchActive = false;
  let lastTouchX = 0;
  let lastTouchY = 0;
  let upwardTouchTravel = 0;

  const setShowJump = (next: boolean) => {
    if (showJump === next) return;
    showJump = next;
    onShowJumpChange?.(next);
  };

  const clearSmoothScrolling = () => {
    smoothScrolling = false;
    if (smoothTimer !== null) {
      clearTimeout(smoothTimer);
      smoothTimer = null;
    }
  };

  const applyInstantScrollToBottom = (el: ScrollableElement) => {
    el.scrollTop = el.scrollHeight;
    lastScrollTop = el.scrollTop;
  };

  const syncJumpVisibility = (el: ScrollableElement) => {
    if (el.clientHeight === 0) return;
    if (!canScrollVertically(el)) {
      pinned = true;
      clearSmoothScrolling();
      setShowJump(false);
      return;
    }
    const distance = getDistanceFromBottom(el);
    setShowJump(!pinned && distance > jumpButtonThresholdPx);
  };

  const unpin = (el: ScrollableElement) => {
    clearSmoothScrolling();
    pinned = false;
    lastScrollTop = el.scrollTop;
    syncJumpVisibility(el);
  };

  const scrollToBottom = (opts?: { behavior?: ScrollBehavior }) => {
    const el = getElement();
    pinned = true;
    setShowJump(false);
    if (!el || el.clientHeight === 0) {
      clearSmoothScrolling();
      return;
    }

    const requested = opts?.behavior ?? 'auto';
    const effective: ScrollBehavior =
      requested === 'smooth' && !prefersReducedMotion() ? 'smooth' : 'auto';

    if (effective === 'smooth' && typeof el.scrollTo === 'function') {
      clearSmoothScrolling();
      smoothScrolling = true;
      // Settle onto exact bottom after the smooth transition so ongoing streaming stays lockstep.
      smoothTimer = setTimeout(() => {
        smoothScrolling = false;
        smoothTimer = null;
        const current = getElement();
        if (pinned && current && current.clientHeight > 0) {
          applyInstantScrollToBottom(current);
        }
      }, SMOOTH_SCROLL_SETTLE_MS);
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    } else {
      clearSmoothScrolling();
      applyInstantScrollToBottom(el);
    }
  };

  return {
    isPinned: () => pinned,
    showJumpToBottom: () => showJump,

    handleScroll() {
      const el = getElement();
      if (!el || el.clientHeight === 0) return;

      if (!canScrollVertically(el)) {
        lastScrollTop = el.scrollTop;
        pinned = true;
        clearSmoothScrolling();
        setShowJump(false);
        return;
      }

      const currentTop = el.scrollTop;
      const delta = currentTop - lastScrollTop;
      const distance = getDistanceFromBottom(el);
      lastScrollTop = currentTop;

      if (delta < -1 && distance > pinThresholdPx) {
        clearSmoothScrolling();
        pinned = false;
      } else if (delta > 0 && distance <= pinThresholdPx) {
        clearSmoothScrolling();
        pinned = true;
      } else if (smoothScrolling && distance <= pinThresholdPx) {
        clearSmoothScrolling();
        pinned = true;
      }

      setShowJump(!pinned && distance > jumpButtonThresholdPx);
    },

    handleWheel(deltaX: number, deltaY: number) {
      const el = getElement();
      if (!el || el.clientHeight === 0) return;
      if (deltaY >= 0 || Math.abs(deltaY) < Math.abs(deltaX)) return;
      if ((el.scrollTop > 0 || smoothScrolling) && canScrollVertically(el)) {
        unpin(el);
      }
    },

    handleTouchStart(clientX: number, clientY: number) {
      touchActive = true;
      lastTouchX = clientX;
      lastTouchY = clientY;
      upwardTouchTravel = 0;
    },

    handleTouchMove(clientX: number, clientY: number) {
      if (!touchActive) {
        touchActive = true;
        lastTouchX = clientX;
        lastTouchY = clientY;
        upwardTouchTravel = 0;
        return;
      }

      const dx = clientX - lastTouchX;
      const dy = clientY - lastTouchY;
      lastTouchX = clientX;
      lastTouchY = clientY;

      const el = getElement();
      if (!el || el.clientHeight === 0) return;

      // Dragging a finger downward (dy > 0) scrolls content upward toward earlier messages.
      if (dy > 0 && Math.abs(dy) >= Math.abs(dx)) {
        upwardTouchTravel += dy;
        if (
          upwardTouchTravel >= TOUCH_UPWARD_INTENT_PX &&
          (el.scrollTop > 0 || smoothScrolling) &&
          canScrollVertically(el)
        ) {
          unpin(el);
        }
      } else if (dy < 0 && Math.abs(dy) >= Math.abs(dx)) {
        upwardTouchTravel = 0;
      }
    },

    handleTouchEnd() {
      touchActive = false;
      upwardTouchTravel = 0;
    },

    handleContentResize() {
      const el = getElement();
      if (!el || el.clientHeight === 0) return;

      if (!canScrollVertically(el)) {
        lastScrollTop = el.scrollTop;
        pinned = true;
        clearSmoothScrolling();
        setShowJump(false);
        return;
      }

      if (pinned && shouldFollowResize()) {
        if (smoothScrolling && typeof el.scrollTo === 'function' && !prefersReducedMotion()) {
          el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
        } else {
          applyInstantScrollToBottom(el);
        }
        setShowJump(false);
      } else {
        syncJumpVisibility(el);
      }
    },

    scrollToBottom,

    pinToBottom() {
      scrollToBottom({ behavior: 'auto' });
    },

    unpin() {
      const el = getElement();
      if (el) {
        unpin(el);
      } else {
        clearSmoothScrolling();
        pinned = false;
      }
    },

    resetSyncFromDom() {
      scrollToBottom({ behavior: 'auto' });
    },

    dispose() {
      clearSmoothScrolling();
      touchActive = false;
      upwardTouchTravel = 0;
    },
  };
}

export function useStickToBottom({
  containerRef,
  contentRef,
  enabled,
  contentTrigger,
  autoFollowResize = true,
}: {
  containerRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  enabled: boolean;
  contentTrigger?: unknown;
  autoFollowResize?: boolean;
}): {
  showJumpToBottom: boolean;
  scrollToBottom: (options?: { behavior?: ScrollBehavior }) => void;
  pinToBottom: () => void;
  unpin: () => void;
} {
  const [showJumpToBottom, setShowJumpToBottom] = useState(false);
  const controllerRef = useRef<StickToBottomController | null>(null);
  const autoFollowResizeRef = useRef(autoFollowResize);

  useEffect(() => {
    autoFollowResizeRef.current = autoFollowResize;
  }, [autoFollowResize]);

  const getController = useCallback((): StickToBottomController => {
    if (!controllerRef.current) {
      controllerRef.current = createStickToBottomController({
        getElement: () => containerRef.current,
        prefersReducedMotion: defaultPrefersReducedMotion,
        shouldFollowResize: () => autoFollowResizeRef.current,
        onShowJumpChange: setShowJumpToBottom,
      });
    }
    return controllerRef.current;
  }, [containerRef]);

  useEffect(() => {
    if (!enabled) return;
    const container = containerRef.current;
    if (!container) return;

    const controller = getController();
    controller.resetSyncFromDom();

    // Follow once more after the first paint frame so hidden -> visible transitions land at the true bottom.
    const rafId =
      typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
        ? window.requestAnimationFrame(() => {
            controller.handleContentResize();
          })
        : null;

    const onScroll = () => controller.handleScroll();
    const onWheel = (event: WheelEvent) => controller.handleWheel(event.deltaX, event.deltaY);
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return;
      controller.handleTouchStart(event.touches[0].clientX, event.touches[0].clientY);
    };
    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length !== 1) return;
      controller.handleTouchMove(event.touches[0].clientX, event.touches[0].clientY);
    };
    const onTouchEnd = () => controller.handleTouchEnd();

    container.addEventListener('scroll', onScroll, { passive: true });
    container.addEventListener('wheel', onWheel, { passive: true });
    container.addEventListener('touchstart', onTouchStart, { passive: true });
    container.addEventListener('touchmove', onTouchMove, { passive: true });
    container.addEventListener('touchend', onTouchEnd, { passive: true });
    container.addEventListener('touchcancel', onTouchEnd, { passive: true });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        controller.handleContentResize();
      });
      observer.observe(container);
      if (contentRef.current) {
        observer.observe(contentRef.current);
      }
    }

    return () => {
      if (rafId !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafId);
      }
      observer?.disconnect();
      container.removeEventListener('scroll', onScroll);
      container.removeEventListener('wheel', onWheel);
      container.removeEventListener('touchstart', onTouchStart);
      container.removeEventListener('touchmove', onTouchMove);
      container.removeEventListener('touchend', onTouchEnd);
      container.removeEventListener('touchcancel', onTouchEnd);
      controller.dispose();
    };
  }, [enabled, containerRef, contentRef, getController]);

  useEffect(() => {
    if (!enabled) return;
    getController().handleContentResize();
  }, [enabled, contentTrigger, getController]);

  const scrollToBottom = useCallback(
    (options?: { behavior?: ScrollBehavior }) => {
      getController().scrollToBottom(options);
    },
    [getController],
  );

  const pinToBottom = useCallback(() => {
    getController().pinToBottom();
  }, [getController]);

  const unpin = useCallback(() => {
    getController().unpin();
  }, [getController]);

  return {
    showJumpToBottom,
    scrollToBottom,
    pinToBottom,
    unpin,
  };
}
