import { describe, expect, it } from 'vitest';
import {
  THEME_BOOT_SCRIPT,
  THEME_STORAGE_KEY,
  getNextTheme,
  parseStoredTheme,
  resolveEffectiveTheme,
} from './theme';

describe('theme helpers', () => {
  it('parses only valid light/dark values', () => {
    expect(parseStoredTheme('light')).toBe('light');
    expect(parseStoredTheme('dark')).toBe('dark');
    expect(parseStoredTheme('system')).toBeNull();
    expect(parseStoredTheme('')).toBeNull();
    expect(parseStoredTheme(null)).toBeNull();
    expect(parseStoredTheme(undefined)).toBeNull();
  });

  it('resolves effective theme from explicit override or system preference fallback', () => {
    expect(resolveEffectiveTheme(null, false)).toBe('light');
    expect(resolveEffectiveTheme(null, true)).toBe('dark');
    expect(resolveEffectiveTheme('dark', false)).toBe('dark');
    expect(resolveEffectiveTheme('light', true)).toBe('light');
    expect(resolveEffectiveTheme('invalid', true)).toBe('dark');
  });

  it('flips instantaneously to the opposite effective theme on click', () => {
    // OS light, no override -> flips to dark
    expect(getNextTheme(null, false)).toBe('dark');
    // OS dark, no override -> flips to light
    expect(getNextTheme(null, true)).toBe('light');
    // Explicit dark -> flips to light regardless of OS
    expect(getNextTheme('dark', false)).toBe('light');
    expect(getNextTheme('dark', true)).toBe('light');
    // Explicit light -> flips to dark regardless of OS
    expect(getNextTheme('light', false)).toBe('dark');
    expect(getNextTheme('light', true)).toBe('dark');
  });

  it('keeps the boot script synchronous, minimal, and keyed to op-theme', () => {
    expect(THEME_BOOT_SCRIPT).toContain(THEME_STORAGE_KEY);
    expect(THEME_BOOT_SCRIPT).toContain('document.documentElement.dataset.theme=t');
  });
});
