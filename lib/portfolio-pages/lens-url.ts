import {
  ENS_NAME_RE,
  ETH_ADDRESS_RE,
  MAX_LENS_TOKENS,
  MAX_PAGE_WALLETS,
  TOKEN_SYMBOL_RE,
} from './constants';

export function isValidLensAddress(raw: string): boolean {
  const trimmed = raw.trim();
  return ETH_ADDRESS_RE.test(trimmed) || ENS_NAME_RE.test(trimmed);
}

export function normalizeLensToken(raw: string): string | null {
  const cleaned = raw.trim().replace(/^\$/, '').toUpperCase();
  return TOKEN_SYMBOL_RE.test(cleaned) ? cleaned : null;
}

export interface FolioLensInput {
  addresses: string[];
  vsAddress: string | null;
  tokens: string[];
  error: string | null;
}

export type RawSearchParams =
  | URLSearchParams
  | Record<string, string | string[] | undefined>;

function readParamValues(params: RawSearchParams, key: string): string[] {
  if (params instanceof URLSearchParams) {
    return params.getAll(key);
  }
  const val = params[key];
  if (Array.isArray(val)) return val;
  return typeof val === 'string' ? [val] : [];
}

function splitCommaValues(rawList: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of rawList) {
    for (const piece of raw.split(',')) {
      const trimmed = piece.trim();
      if (trimmed) out.push(trimmed);
    }
  }
  return out;
}

/**
 * Parses and validates URL lens overrides (?address=a,b, ?vs=b, ?token=SOL,BTC)
 * without throwing on malformed user input; invalid entries surface an inline error.
 */
export function parseLensSearchParams(searchParams?: RawSearchParams | null): FolioLensInput {
  if (!searchParams) {
    return { addresses: [], vsAddress: null, tokens: [], error: null };
  }

  const errors: string[] = [];
  const addrSeen = new Set<string>();
  const addresses: string[] = [];

  for (const raw of splitCommaValues(readParamValues(searchParams, 'address'))) {
    if (!isValidLensAddress(raw)) {
      errors.push(`Invalid address or ENS name "${raw.slice(0, 32)}".`);
      continue;
    }
    const normalized = raw.toLowerCase();
    if (addrSeen.has(normalized)) continue;
    if (addresses.length >= MAX_PAGE_WALLETS) continue;
    addrSeen.add(normalized);
    addresses.push(normalized);
  }

  let vsAddress: string | null = null;
  const rawVsList = splitCommaValues(readParamValues(searchParams, 'vs'));
  if (rawVsList.length > 0) {
    const rawVs = rawVsList[0];
    if (!isValidLensAddress(rawVs)) {
      errors.push(`Invalid comparison address "${rawVs.slice(0, 32)}".`);
    } else {
      const normalizedVs = rawVs.toLowerCase();
      vsAddress = normalizedVs;
      if (!addrSeen.has(normalizedVs) && addresses.length < MAX_PAGE_WALLETS) {
        addrSeen.add(normalizedVs);
        addresses.push(normalizedVs);
      }
    }
  }

  const tokSeen = new Set<string>();
  const tokens: string[] = [];
  for (const raw of splitCommaValues(readParamValues(searchParams, 'token'))) {
    const normalized = normalizeLensToken(raw);
    if (!normalized) {
      errors.push(`Invalid token symbol "${raw.slice(0, 20)}".`);
      continue;
    }
    if (tokSeen.has(normalized)) continue;
    if (tokens.length >= MAX_LENS_TOKENS) continue;
    tokSeen.add(normalized);
    tokens.push(normalized);
  }

  return {
    addresses,
    vsAddress,
    tokens,
    error: errors.length > 0 ? errors[0] : null,
  };
}

export function buildLensQueryString(input: {
  addresses?: readonly string[];
  vs?: string | null;
  tokens?: readonly string[];
  card?: string | null;
}): string {
  const qs = new URLSearchParams();
  if (input.card) qs.set('card', input.card);

  const addrs = (input.addresses ?? []).map((a) => a.trim()).filter(Boolean);
  const vs = input.vs?.trim() || null;

  if (vs && addrs.length >= 1) {
    qs.set('address', addrs[0]);
    if (vs.toLowerCase() !== addrs[0].toLowerCase()) {
      qs.set('vs', vs);
    }
  } else if (addrs.length > 0) {
    qs.set('address', addrs.slice(0, MAX_PAGE_WALLETS).join(','));
  }

  const toks = (input.tokens ?? [])
    .map((t) => normalizeLensToken(t))
    .filter((t): t is string => Boolean(t));
  if (toks.length > 0) {
    qs.set('token', [...new Set(toks)].slice(0, MAX_LENS_TOKENS).join(','));
  }

  const str = qs.toString();
  return str ? `?${str}` : '';
}
