'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  THEME_STORAGE_KEY,
  getNextTheme,
  parseStoredTheme,
  resolveEffectiveTheme,
  type ThemeMode,
} from '@/lib/theme';
import { MoonIcon, SunIcon } from './icons';

function readSystemDark(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function ThemeToggle() {
  // Icon visibility is pure CSS (zero hydration flicker); React state keeps aria-label/title in sync after hydration.
  const [effective, setEffective] = useState<ThemeMode | null>(null);

  const syncFromEnvironment = useCallback(() => {
    const attr = document.documentElement.dataset.theme;
    setEffective(resolveEffectiveTheme(attr, readSystemDark()));
  }, []);

  useEffect(() => {
    const frame = window.requestAnimationFrame(syncFromEnvironment);
    const mq = window.matchMedia('(prefers-color-scheme: dark)');

    const onMediaChange = () => {
      if (!parseStoredTheme(document.documentElement.dataset.theme)) {
        setEffective(mq.matches ? 'dark' : 'light');
      }
    };

    const onStorage = (event: StorageEvent) => {
      if (event.key !== THEME_STORAGE_KEY) return;
      const next = parseStoredTheme(event.newValue);
      if (next) {
        document.documentElement.dataset.theme = next;
        setEffective(next);
      } else {
        delete document.documentElement.dataset.theme;
        setEffective(readSystemDark() ? 'dark' : 'light');
      }
    };

    mq.addEventListener('change', onMediaChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.cancelAnimationFrame(frame);
      mq.removeEventListener('change', onMediaChange);
      window.removeEventListener('storage', onStorage);
    };
  }, [syncFromEnvironment]);

  const handleToggle = () => {
    const next = getNextTheme(document.documentElement.dataset.theme, readSystemDark());
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage quota / private mode failures.
    }
    setEffective(next);
  };

  const label =
    effective === 'dark'
      ? 'Switch to light theme'
      : effective === 'light'
        ? 'Switch to dark theme'
        : 'Toggle color theme';

  return (
    <button
      type="button"
      className="theme-toggle"
      data-testid="theme-toggle"
      aria-label={label}
      title={label}
      onClick={handleToggle}
    >
      <span className="theme-icon theme-icon-moon">
        <MoonIcon />
      </span>
      <span className="theme-icon theme-icon-sun">
        <SunIcon />
      </span>
    </button>
  );
}
