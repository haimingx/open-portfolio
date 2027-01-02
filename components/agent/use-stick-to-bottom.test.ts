import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createStickToBottomController,
  getDistanceFromBottom,
  JUMP_BUTTON_THRESHOLD_PX,
  PIN_THRESHOLD_PX,
  type ScrollableElement,
} from './use-stick-to-bottom';

function makeScrollElement(initial?: {
  scrollTop?: number;
  scrollHeight?: number;
  clientHeight?: number;
}) {
  let scrollTopValue = initial?.scrollTop ?? 0;
  const scrollToCalls: Array<{ top: number; behavior?: ScrollBehavior }> = [];

  const el: ScrollableElement = {
    scrollHeight: initial?.scrollHeight ?? 400,
    clientHeight: initial?.clientHeight ?? 400,
    get scrollTop() {
      return scrollTopValue;
    },
    set scrollTop(next: number) {
      const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
      scrollTopValue = Math.max(0, Math.min(next, maxTop));
    },
    scrollTo(options) {
      scrollToCalls.push(options);
      if (options.behavior !== 'smooth') {
        el.scrollTop = options.top;
      }
    },
  };

  return { el, scrollToCalls };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('createStickToBottomController', () => {
  it('starts pinned by default and tracks dynamic content growth without false unpins', () => {
    const { el } = makeScrollElement({ scrollHeight: 400, clientHeight: 400 });
    const jumpChanges: boolean[] = [];
    const ctrl = createStickToBottomController({
      getElement: () => el,
      onShowJumpChange: (show) => jumpChanges.push(show),
    });

    expect(ctrl.isPinned()).toBe(true);
    expect(ctrl.showJumpToBottom()).toBe(false);

    // Streaming chunks expand scrollHeight repeatedly -> scrollTop stays locked to bottom.
    for (const nextHeight of [520, 740, 1120, 1600]) {
      el.scrollHeight = nextHeight;
      ctrl.handleContentResize();
      expect(el.scrollTop).toBe(nextHeight - el.clientHeight);
      expect(ctrl.isPinned()).toBe(true);
      expect(ctrl.showJumpToBottom()).toBe(false);

      // Browser fires an async scroll event after the programmatic write.
      ctrl.handleScroll();
      expect(ctrl.isPinned()).toBe(true);
    }

    // Even if height briefly shrinks at bottom (e.g. shimmer removed), clamping keeps distance=0 -> stays pinned.
    el.scrollHeight = 1540;
    el.scrollTop = 1540 - el.clientHeight;
    ctrl.handleScroll();
    expect(ctrl.isPinned()).toBe(true);
    expect(ctrl.showJumpToBottom()).toBe(false);
    expect(jumpChanges).toEqual([]);
  });

  it('unpins immediately on upward wheel and never snaps back on subsequent streaming chunks', () => {
    const { el } = makeScrollElement({ scrollHeight: 1200, clientHeight: 400 });
    const jumpChanges: boolean[] = [];
    const ctrl = createStickToBottomController({
      getElement: () => el,
      onShowJumpChange: (show) => jumpChanges.push(show),
    });

    ctrl.resetSyncFromDom();
    expect(el.scrollTop).toBe(800);

    // Horizontal or downward wheel does not unpin.
    ctrl.handleWheel(-40, -10);
    ctrl.handleWheel(0, 40);
    expect(ctrl.isPinned()).toBe(true);

    // Small upward wheel nudge (e.g. -20px, within 36px of bottom) immediately unpins synchronously
    // and its resulting scroll event does NOT falsely re-pin.
    ctrl.handleWheel(0, -20);
    expect(ctrl.isPinned()).toBe(false);
    el.scrollTop = 780;
    ctrl.handleScroll();
    expect(ctrl.isPinned()).toBe(false);
    expect(ctrl.showJumpToBottom()).toBe(false);

    // Streaming continues adding content below -> viewport never snaps back and jump button appears past 64px.
    el.scrollHeight = 1240;
    ctrl.handleContentResize();
    expect(el.scrollTop).toBe(780);
    expect(getDistanceFromBottom(el)).toBe(60);
    expect(ctrl.showJumpToBottom()).toBe(false);

    el.scrollHeight = 1400;
    ctrl.handleContentResize();
    expect(el.scrollTop).toBe(780);
    expect(getDistanceFromBottom(el)).toBe(220);
    expect(ctrl.showJumpToBottom()).toBe(true);

    // Additional streaming chunks do not snap back or emit redundant state updates.
    el.scrollHeight = 1650;
    ctrl.handleContentResize();
    expect(el.scrollTop).toBe(780);
    expect(jumpChanges).toEqual([true]);
  });

  it('unpins immediately on mobile downward finger drag (scrolling content up) while ignoring horizontal scrubs', () => {
    const { el } = makeScrollElement({ scrollHeight: 1400, clientHeight: 400 });
    const ctrl = createStickToBottomController({ getElement: () => el });

    ctrl.resetSyncFromDom();
    expect(el.scrollTop).toBe(1000);

    // Horizontal touch drag (e.g. sparkline scrub) must NOT unpin.
    ctrl.handleTouchStart(80, 300);
    ctrl.handleTouchMove(140, 303);
    ctrl.handleTouchEnd();
    expect(ctrl.isPinned()).toBe(true);

    // Upward finger drag (scrolling content down) must NOT unpin.
    ctrl.handleTouchStart(180, 350);
    ctrl.handleTouchMove(180, 290);
    ctrl.handleTouchEnd();
    expect(ctrl.isPinned()).toBe(true);

    // Downward finger drag (clientY increases -> content scrolls UP) immediately unpins.
    ctrl.handleTouchStart(180, 280);
    ctrl.handleTouchMove(180, 340);
    expect(ctrl.isPinned()).toBe(false);
    el.scrollTop = 760;
    ctrl.handleScroll();
    ctrl.handleTouchEnd();

    expect(ctrl.isPinned()).toBe(false);
    expect(ctrl.showJumpToBottom()).toBe(true);

    // Subsequent streaming updates preserve the user's exact reading position.
    el.scrollHeight = 1900;
    ctrl.handleContentResize();
    expect(el.scrollTop).toBe(760);
    expect(ctrl.isPinned()).toBe(false);
  });

  it('unpins on direct upward scroll past PIN_THRESHOLD_PX and re-pins when returning within PIN_THRESHOLD_PX', () => {
    const { el } = makeScrollElement({ scrollHeight: 1200, clientHeight: 400 });
    const jumpChanges: boolean[] = [];
    const ctrl = createStickToBottomController({
      getElement: () => el,
      onShowJumpChange: (show) => jumpChanges.push(show),
    });

    ctrl.resetSyncFromDom();
    expect(el.scrollTop).toBe(800);

    // Scrollbar drag or keyboard PageUp moves scrollTop upward past 36px threshold.
    el.scrollTop = 800 - (JUMP_BUTTON_THRESHOLD_PX + 20);
    ctrl.handleScroll();
    expect(ctrl.isPinned()).toBe(false);
    expect(ctrl.showJumpToBottom()).toBe(true);

    // Streaming grows content while unpinned -> never snaps back.
    el.scrollHeight = 1500;
    ctrl.handleContentResize();
    expect(el.scrollTop).toBe(800 - (JUMP_BUTTON_THRESHOLD_PX + 20));
    expect(ctrl.isPinned()).toBe(false);

    // Scrolling partway down (between 36px and 64px from bottom) hides button before re-pinning.
    el.scrollTop = 1500 - 400 - 50;
    ctrl.handleScroll();
    expect(ctrl.isPinned()).toBe(false);
    expect(ctrl.showJumpToBottom()).toBe(false);

    // Scrolling downward into <= 36px from bottom re-pins automatically.
    el.scrollTop = 1500 - 400 - PIN_THRESHOLD_PX;
    ctrl.handleScroll();
    expect(ctrl.isPinned()).toBe(true);
    expect(ctrl.showJumpToBottom()).toBe(false);

    // Subsequent streaming now resumes following bottom.
    el.scrollHeight = 1750;
    ctrl.handleContentResize();
    expect(el.scrollTop).toBe(1350);
    expect(jumpChanges).toEqual([true, false]);
  });

  it('re-pins on scrollToBottom, honors prefers-reduced-motion, and lets user interrupt smooth scroll', () => {
    vi.useFakeTimers();

    // 1. Reduced motion -> uses instant scrollTop write (no smooth scrollTo).
    const reduced = makeScrollElement({ scrollHeight: 1400, clientHeight: 400 });
    const reducedCtrl = createStickToBottomController({
      getElement: () => reduced.el,
      prefersReducedMotion: () => true,
    });
    reducedCtrl.resetSyncFromDom();
    reduced.el.scrollTop = 200;
    reducedCtrl.handleScroll();
    expect(reducedCtrl.isPinned()).toBe(false);
    expect(reducedCtrl.showJumpToBottom()).toBe(true);

    reducedCtrl.scrollToBottom({ behavior: 'smooth' });
    expect(reduced.scrollToCalls).toEqual([]);
    expect(reduced.el.scrollTop).toBe(1000);
    expect(reducedCtrl.isPinned()).toBe(true);
    expect(reducedCtrl.showJumpToBottom()).toBe(false);

    // 2. Normal motion -> calls smooth scrollTo, hides jump button immediately, and settles cleanly.
    const smooth = makeScrollElement({ scrollHeight: 1400, clientHeight: 400 });
    const smoothCtrl = createStickToBottomController({
      getElement: () => smooth.el,
      prefersReducedMotion: () => false,
    });
    smoothCtrl.resetSyncFromDom();
    smooth.el.scrollTop = 150;
    smoothCtrl.handleScroll();
    expect(smoothCtrl.showJumpToBottom()).toBe(true);

    smoothCtrl.scrollToBottom({ behavior: 'smooth' });
    expect(smooth.scrollToCalls).toEqual([{ top: 1400, behavior: 'smooth' }]);
    expect(smoothCtrl.isPinned()).toBe(true);
    expect(smoothCtrl.showJumpToBottom()).toBe(false);

    // Intermediate smooth animation frame does not flash jump button back on.
    smooth.el.scrollTop = 500;
    smoothCtrl.handleScroll();
    expect(smoothCtrl.isPinned()).toBe(true);
    expect(smoothCtrl.showJumpToBottom()).toBe(false);

    // User wheeling up mid-smooth-scroll immediately cancels settle timer and unpins.
    smoothCtrl.handleWheel(0, -30);
    expect(smoothCtrl.isPinned()).toBe(false);
    expect(smoothCtrl.showJumpToBottom()).toBe(true);

    vi.advanceTimersByTime(600);
    expect(smooth.el.scrollTop).toBe(500);
    expect(smoothCtrl.isPinned()).toBe(false);

    // pinToBottom immediately snaps to bottom and re-pins (e.g. submitting a new prompt or switching sessions).
    smoothCtrl.pinToBottom();
    expect(smooth.el.scrollTop).toBe(1000);
    expect(smoothCtrl.isPinned()).toBe(true);
    expect(smoothCtrl.showJumpToBottom()).toBe(false);

    smoothCtrl.dispose();
    reducedCtrl.dispose();
  });

  it('does not yank scrollTop when content resizes while idle (shouldFollowResize returns false)', () => {
    let streaming = false;
    const { el } = makeScrollElement({ scrollTop: 320, scrollHeight: 720, clientHeight: 400 });
    const ctrl = createStickToBottomController({
      getElement: () => el,
      shouldFollowResize: () => streaming,
    });

    ctrl.resetSyncFromDom();
    expect(el.scrollTop).toBe(320);

    // User clicks Preview on an inline Folio card while idle -> scrollHeight grows by 300px, scrollTop MUST stay at 320px!
    el.scrollHeight = 1020;
    ctrl.handleContentResize();
    expect(el.scrollTop).toBe(320);

    // When active streaming resumes, handleContentResize follows growth again.
    streaming = true;
    el.scrollHeight = 1200;
    ctrl.handleContentResize();
    expect(el.scrollTop).toBe(800);

    ctrl.dispose();
  });
});
