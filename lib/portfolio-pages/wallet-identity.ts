import { shortAddress } from '@/lib/format';
import { ETH_ADDRESS_RE } from './constants';

function normalizeAddressToken(value: string): string {
  // Normalize ASCII ".."/"..." and Unicode "…" identically so "0xa9d1...3e43" matches shortAddress().
  return value.trim().toLowerCase().replace(/\.{2,}|…/g, '…');
}

/**
 * Returns true when a label/title is just the wallet's full address or a truncated
 * prefix/suffix form of that same address (e.g. "0xa9d1...3e43" or "0xa9d1…3e43").
 */
export function isAddressLikeLabel(
  label: string | null | undefined,
  address: string,
): boolean {
  if (!label) return false;
  const trimmed = label.trim();
  if (!trimmed) return false;
  const normLabel = normalizeAddressToken(trimmed);
  const normAddr = address.trim().toLowerCase();
  if (!normAddr) return false;
  const normShort = normalizeAddressToken(shortAddress(address));
  if (normLabel === normAddr || normLabel === normShort) return true;

  const match = /^0x([0-9a-f]{2,12})…([0-9a-f]{2,8})$/.exec(normLabel);
  if (match && normAddr.startsWith(`0x${match[1]}`) && normAddr.endsWith(match[2])) {
    return true;
  }
  return false;
}

/**
 * Picks the first human-readable badge name (custom label or ENS) that is distinct from
 * the wallet's canonical/short address. Returns null for raw 0x wallets without a distinct name.
 */
export function distinctWalletBadgeName(
  address: string,
  ...candidates: Array<string | null | undefined>
): string | null {
  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (trimmed && !isAddressLikeLabel(trimmed, address)) {
      return trimmed;
    }
  }
  return null;
}

const RAW_HEX_SYMBOL_RE = /^0x[0-9a-f]{4,}(?:(?:\.{2,}|…)[0-9a-f]{2,})?$/i;

/**
 * Returns true when a transfer/token symbol is missing or is merely a raw 0x contract hash
 * (full or truncated) rather than a human-readable ticker symbol.
 */
export function isRawContractSymbol(
  symbol: string | null | undefined,
  tokenId?: string | null,
): boolean {
  if (!symbol) return true;
  const trimmed = symbol.trim();
  if (!trimmed) return true;
  if (tokenId && isAddressLikeLabel(trimmed, tokenId)) return true;
  return RAW_HEX_SYMBOL_RE.test(trimmed);
}

const LEADING_DELIM_RE = /^(?:(?:'s|’s))?(?:\s*[—–\-·:|/]\s*|\s+)/i;
const LEADING_TRUNC_ADDR_RE = /^(0x[0-9a-f]{2,12}(?:\.{2,}|…)[0-9a-f]{2,8})/i;

/**
 * Strips a redundant leading wallet identifier (ENS name, custom label, full or truncated 0x address)
 * from a single-wallet Folio Hero title when the masthead already displays the wallet identity pill directly above.
 * - Returns `null` if the title equals the wallet name (exact duplicate).
 * - Returns the clean remainder if the title starts with `<walletName><delimiter><remainder>`.
 * - Returns the original trimmed title unchanged when no leading wallet prefix matches.
 */
export function stripLeadingWalletPrefix(
  title: string,
  walletNames: readonly (string | null | undefined)[],
): string | null {
  const trimmed = title.trim();
  if (!trimmed) return null;

  const fullAddresses: string[] = [];
  const candidateSet = new Set<string>();

  for (const raw of walletNames) {
    const clean = raw?.trim();
    if (!clean) continue;
    candidateSet.add(clean);
    if (ETH_ADDRESS_RE.test(clean)) {
      fullAddresses.push(clean);
      candidateSet.add(shortAddress(clean));
      candidateSet.add(shortAddress(clean).replace(/…/g, '...'));
    }
  }

  const lowerTitle = trimmed.toLowerCase();

  // 1. Exact duplicate check (including truncated 0x address variants)
  for (const addr of fullAddresses) {
    if (isAddressLikeLabel(trimmed, addr)) return null;
  }
  const candidates = [...candidateSet].sort((a, b) => b.length - a.length);
  for (const cand of candidates) {
    if (lowerTitle === cand.toLowerCase()) return null;
  }

  // 2. Truncated 0x address prefix match against any full address (handles variable slice lengths)
  const truncMatch = LEADING_TRUNC_ADDR_RE.exec(trimmed);
  if (truncMatch) {
    const prefix = truncMatch[1];
    if (fullAddresses.some((addr) => isAddressLikeLabel(prefix, addr))) {
      const rest = trimmed.slice(prefix.length);
      const delim = LEADING_DELIM_RE.exec(rest);
      if (delim) {
        const remainder = rest.slice(delim[0].length).trim();
        return remainder.length > 0 ? remainder : null;
      }
    }
  }

  // 3. Named / ENS / label prefix match requiring a clean delimiter or whitespace boundary
  for (const cand of candidates) {
    if (!lowerTitle.startsWith(cand.toLowerCase())) continue;
    const rest = trimmed.slice(cand.length);
    const delim = LEADING_DELIM_RE.exec(rest);
    if (!delim) continue;
    const remainder = rest.slice(delim[0].length).trim();
    return remainder.length > 0 ? remainder : null;
  }

  return trimmed;
}
