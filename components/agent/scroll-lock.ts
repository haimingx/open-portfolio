'use client';

import { useEffect, type RefObject } from 'react';

/** Sub-pixel tolerance when checking whether a scroll container has remaining scroll room. */
export const SCROLL_BOUNDARY_EPSILON_PX = 1;

const OVERLAY_LOCK_CLASS = 'agent-overlay-open';

export interface ScrollMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
}

/**
 * Determines whether a scroll container has remaining room in the requested scroll direction.
 * Positive deltas move toward the bottom/right; negative deltas move toward the top/left.
 */
export function canConsumeScrollDelta(
  metrics: ScrollMetrics,
  scrollDeltaX: number,
  scrollDeltaY: number,
): boolean {
  const vertical = Math.abs(scrollDeltaY) >= Math.abs(scrollDeltaX);
  if (vertical) {
    if (metrics.scrollHeight <= metrics.clientHeight + SCROLL_BOUNDARY_EPSILON_PX) {
      return false;
    }
    if (scrollDeltaY < 0) return metrics.scrollTop > 0;
    if (scrollDeltaY > 0) {
      return (
        metrics.scrollTop + metrics.clientHeight <
        metrics.scrollHeight - SCROLL_BOUNDARY_EPSILON_PX
      );
    }
    return false;
  }

  if (metrics.scrollWidth <= metrics.clientWidth + SCROLL_BOUNDARY_EPSILON_PX) {
    return false;
  }
  if (scrollDeltaX < 0) return metrics.scrollLeft > 0;
  if (scrollDeltaX > 0) {
    return (
      metrics.scrollLeft + metrics.clientWidth <
      metrics.scrollWidth - SCROLL_BOUNDARY_EPSILON_PX
    );
  }
  return false;
}

function isScrollableOverflow(value: string): boolean {
  return value === 'auto' || value === 'scroll' || value === 'overlay';
}

function findScrollableTarget(
  target: EventTarget | null,
  boundary: HTMLElement,
  scrollDeltaX: number,
  scrollDeltaY: number,
): HTMLElement | null {
  if (!(target instanceof Node) || !boundary.contains(target)) return null;
  const vertical = Math.abs(scrollDeltaY) >= Math.abs(scrollDeltaX);
  let current: HTMLElement | null =
    target instanceof HTMLElement ? target : target.parentElement;

  while (current) {
    const style = window.getComputedStyle(current);
    const axisScrollable = vertical
      ? isScrollableOverflow(style.overflowY)
      : isScrollableOverflow(style.overflowX);
    if (axisScrollable && canConsumeScrollDelta(current, scrollDeltaX, scrollDeltaY)) {
      return current;
    }
    if (current === boundary) break;
    current = current.parentElement;
  }
  return null;
}

function hasVerticalOnlyTouchAction(target: EventTarget | null, boundary: HTMLElement): boolean {
  if (!(target instanceof Node) || !boundary.contains(target)) return false;
  let current: HTMLElement | null =
    target instanceof HTMLElement ? target : target.parentElement;

  while (current) {
    if (window.getComputedStyle(current).touchAction === 'pan-y') return true;
    if (current === boundary) break;
    current = current.parentElement;
  }
  return false;
}

/**
 * Isolates scroll while the Assistant is an overlay (<= 767px) or History popover is open:
 * - Overlay mode locks root scrolling via `html.agent-overlay-open` without shifting `window.scrollY`
 *   and guards document-level wheel/touchmove events against iOS WebKit scroll bleed-through.
 * - Docked split-pane mode (>= 768px) leaves host scrolling unlocked and only scopes drawer events while History is open.
 */
export function useDrawerScrollIsolation({
  locked,
  containHistory,
  drawerRef,
  historyListRef,
}: {
  locked: boolean;
  containHistory: boolean;
  drawerRef: RefObject<HTMLElement | null>;
  historyListRef: RefObject<HTMLElement | null>;
}): void {
  useEffect(() => {
    if (!locked) return;
    const html = document.documentElement;
    html.classList.add(OVERLAY_LOCK_CLASS);
    return () => {
      html.classList.remove(OVERLAY_LOCK_CLASS);
    };
  }, [locked]);

  useEffect(() => {
    if (!locked && !containHistory) return;
    const listenerTarget: Document | HTMLElement | null = locked
      ? document
      : drawerRef.current;
    if (!listenerTarget) return;

    let lastX = 0;
    let lastY = 0;

    const getBoundary = () => (containHistory ? historyListRef.current : drawerRef.current);

    const onWheel = (event: Event) => {
      const e = event as WheelEvent;
      const boundary = getBoundary();
      if (!boundary || !findScrollableTarget(e.target, boundary, e.deltaX, e.deltaY)) {
        if (e.cancelable) e.preventDefault();
      }
    };

    const onTouchStart = (event: Event) => {
      const e = event as TouchEvent;
      if (e.touches.length !== 1) return;
      lastX = e.touches[0].clientX;
      lastY = e.touches[0].clientY;
    };

    const onTouchMove = (event: Event) => {
      const e = event as TouchEvent;
      if (e.touches.length !== 1) return;

      const touch = e.touches[0];
      const scrollDeltaX = lastX - touch.clientX;
      const scrollDeltaY = lastY - touch.clientY;
      lastX = touch.clientX;
      lastY = touch.clientY;
      if (scrollDeltaX === 0 && scrollDeltaY === 0) return;

      const boundary = getBoundary();
      if (!boundary) {
        if (e.cancelable) e.preventDefault();
        return;
      }

      if (
        Math.abs(scrollDeltaX) > Math.abs(scrollDeltaY) &&
        hasVerticalOnlyTouchAction(e.target, boundary)
      ) {
        return;
      }

      if (!findScrollableTarget(e.target, boundary, scrollDeltaX, scrollDeltaY)) {
        if (e.cancelable) e.preventDefault();
      }
    };

    listenerTarget.addEventListener('wheel', onWheel, { passive: false });
    listenerTarget.addEventListener('touchstart', onTouchStart, { passive: true });
    listenerTarget.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      listenerTarget.removeEventListener('wheel', onWheel);
      listenerTarget.removeEventListener('touchstart', onTouchStart);
      listenerTarget.removeEventListener('touchmove', onTouchMove);
    };
  }, [locked, containHistory, drawerRef, historyListRef]);
}
