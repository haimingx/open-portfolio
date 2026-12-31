const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const INTERNAL_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa'];
const MAX_URL_LENGTH = 2048;

export interface ParsedExternalHttpsUrl {
  url: string;
  domain: string;
  dedupeKey: string;
}

/**
 * Validates and parses an external HTTPS URL against SSRF, credential injection, raw IP literals
 * (loopback, private, link-local, CGNAT, multicast, reserved, IPv6), and local/internal hosts.
 */
export function parseSafeExternalHttpsUrl(raw: unknown): ParsedExternalHttpsUrl | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;

  const rawHost = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (!rawHost || !rawHost.includes('.')) return null;
  // Reject IPv6 brackets/colons, all raw IPv4 literals (including normalized decimal/hex/octal forms), and local/internal suffixes.
  if (rawHost.includes(':') || rawHost.includes('[') || rawHost.includes(']')) return null;
  if (IPV4_RE.test(rawHost)) return null;
  if (rawHost === 'localhost' || INTERNAL_HOST_SUFFIXES.some((s) => rawHost.endsWith(s))) {
    return null;
  }

  const domain = rawHost.replace(/^www\./i, '');
  if (!domain || !domain.includes('.')) return null;

  const cleanPath = parsed.pathname.replace(/\/+$/, '') || '/';
  const dedupeKey = `${domain}${cleanPath}${parsed.search}`.toLowerCase();

  return {
    url: parsed.toString(),
    domain,
    dedupeKey,
  };
}

/**
 * Returns a normalized safe external HTTPS URL string, or null if rejected.
 */
export function safeExternalHttpsUrl(raw: unknown): string | null {
  return parseSafeExternalHttpsUrl(raw)?.url ?? null;
}
