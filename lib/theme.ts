export type ThemeMode = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'op-theme';

export const THEME_BOOT_SCRIPT = `try{var t=localStorage.getItem('${THEME_STORAGE_KEY}');if(t==='light'||t==='dark'){document.documentElement.dataset.theme=t;}}catch(e){}`;

export function parseStoredTheme(raw: string | null | undefined): ThemeMode | null {
  if (raw === 'light' || raw === 'dark') return raw;
  return null;
}

export function resolveEffectiveTheme(
  override: string | null | undefined,
  systemPrefersDark: boolean,
): ThemeMode {
  const explicit = parseStoredTheme(override);
  if (explicit) return explicit;
  return systemPrefersDark ? 'dark' : 'light';
}

export function getNextTheme(
  override: string | null | undefined,
  systemPrefersDark: boolean,
): ThemeMode {
  return resolveEffectiveTheme(override, systemPrefersDark) === 'dark' ? 'light' : 'dark';
}
