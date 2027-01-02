'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';

export interface UseHorizontalResizeOptions {
  /** Current effective width in px (used for ArrowLeft/ArrowRight keyboard stepping). */
  width: number;
  /** Keyboard step in px (default 16). */
  step?: number;
  /** `'left'` grows as pointer moves left (right-docked drawer); `'right'` grows as pointer moves right (left sidebar). */
  direction: 'left' | 'right';
  /** Computes desired width from pointer clientX during drag. */
  measureWidth: (clientX: number) => number;
  /** Applies the updated width (with `persist=true` on pointerup / keyboard commit). */
  onCommit: (nextWidth: number, persist: boolean) => void;
  /** Resets width to default on Home key or double-click. */
  onReset: () => void;
  /** Optional external listener notified when drag resize starts/ends. */
  onResizingChange?: (resizing: boolean) => void;
}

/**
 * Shared pointer + keyboard horizontal resize controller for WorkspaceSidebar and docked AgentDrawer.
 */
export function useHorizontalResize({
  width,
  step = 16,
  direction,
  measureWidth,
  onCommit,
  onReset,
  onResizingChange,
}: UseHorizontalResizeOptions) {
  const [isResizing, setIsResizing] = useState(false);
  const cleanupRef = useRef<(() => void) | null>(null);

  const updateResizing = useCallback(
    (active: boolean) => {
      setIsResizing(active);
      onResizingChange?.(active);
    },
    [onResizingChange],
  );

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const handleResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      cleanupRef.current?.();

      const prevUserSelect = document.documentElement.style.userSelect;
      const prevCursor = document.documentElement.style.cursor;
      document.documentElement.style.userSelect = 'none';
      document.documentElement.style.cursor = 'col-resize';
      updateResizing(true);

      let latestWidth: number | null = null;

      const onPointerMove = (moveEvent: PointerEvent) => {
        const nextWidth = measureWidth(moveEvent.clientX);
        latestWidth = nextWidth;
        onCommit(nextWidth, false);
      };

      const teardown = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        document.documentElement.style.userSelect = prevUserSelect;
        document.documentElement.style.cursor = prevCursor;
        updateResizing(false);
      };

      const finish = () => {
        teardown();
        if (latestWidth !== null) {
          onCommit(latestWidth, true);
        }
        cleanupRef.current = null;
      };

      cleanupRef.current = teardown;
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [measureWidth, onCommit, updateResizing],
  );

  const handleResizeKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      const delta = direction === 'left' ? -step : step;
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        onCommit(width + delta, true);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        onCommit(width - delta, true);
      } else if (event.key === 'Home') {
        event.preventDefault();
        onReset();
      }
    },
    [direction, onCommit, onReset, step, width],
  );

  return {
    isResizing,
    handleResizePointerDown,
    handleResizeKeyDown,
  };
}
