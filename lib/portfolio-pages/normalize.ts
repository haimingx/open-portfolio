import { BLOCK_META } from './block-meta';
import {
  MAX_PAGE_WALLETS,
  MAX_SCOPED_PROTOCOLS,
  PAGE_BLOCK_TYPES,
  PAGE_COLOR_MODES,
  PAGE_PALETTES,
  type PageBlockType,
} from './constants';

const BLOCK_TYPE_PREFIX: Record<PageBlockType, string> = Object.fromEntries(
  PAGE_BLOCK_TYPES.map((t) => [t, BLOCK_META[t].idPrefix]),
) as Record<PageBlockType, string>;

const BLOCK_TYPE_ALIASES: Record<string, PageBlockType> = Object.fromEntries(
  PAGE_BLOCK_TYPES.flatMap((t) => {
    const snake = t.replace(/-/g, '_');
    return snake === t ? [[t, t]] : [[t, t], [snake, t]];
  }),
) as Record<string, PageBlockType>;

const VALID_PALETTES = new Set<string>(PAGE_PALETTES);
const VALID_COLOR_MODES = new Set<string>(PAGE_COLOR_MODES);

// Lowercase enum keys shared across block types (normalized in a single loop).
const LOWER_ENUM_KEYS = [
  'chain',
  'span',
  'variant',
  'kind',
  'category',
  'sortBy',
  'filter',
  'tone',
  'groupBy',
  'display',
  'direction',
] as const;

/**
 * Unwraps accidentally JSON-stringified objects or arrays emitted by LLM tool callers.
 */
export function unwrapJsonValue(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return raw;
    }
  }
  return raw;
}

function sanitizeSlugId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return cleaned.length > 0 ? cleaned : null;
}

function allocateUniqueId(preferred: string | null, prefix: string, used: Set<string>): string {
  if (preferred && !used.has(preferred)) {
    used.add(preferred);
    return preferred;
  }
  const base = preferred ?? prefix;
  let seq = 1;
  while (seq <= 999) {
    const suffix = `_${seq}`;
    const candidate = `${base.slice(0, 32 - suffix.length)}${suffix}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
    seq += 1;
  }
  const fallback = `${prefix.slice(0, 20)}_${Date.now().toString(36).slice(-6)}`;
  used.add(fallback);
  return fallback;
}

function normalizeLowerTrim(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  const trimmed = raw.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeOptionalTrim(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeWalletIdRef(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  return sanitizeSlugId(raw) ?? raw.trim().toLowerCase();
}

function normalizeMetricName(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  const cleaned = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return cleaned || undefined;
}

function normalizeWatchlistOp(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  const trimmed = raw.trim();
  if (trimmed === '≥') return '>=';
  if (trimmed === '≤') return '<=';
  return trimmed;
}

function normalizeSymbolToken(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  const cleaned = raw.trim().replace(/^\$/, '').toUpperCase();
  return cleaned.length > 0 ? cleaned : undefined;
}

function normalizeSymbolList(raw: unknown): unknown {
  const unwrapped = unwrapJsonValue(raw);
  const arr = Array.isArray(unwrapped)
    ? unwrapped
    : typeof unwrapped === 'string'
      ? unwrapped.split(',')
      : null;
  if (!arr) return raw;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim().replace(/^\$/, '').toUpperCase();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

function normalizeProtocolList(raw: unknown): string[] | undefined {
  const unwrapped = unwrapJsonValue(raw);
  const arr = Array.isArray(unwrapped)
    ? unwrapped
    : typeof unwrapped === 'string'
      ? unwrapped.split(',')
      : null;
  if (!arr) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= MAX_SCOPED_PROTOCOLS) break;
  }
  return out.length > 0 ? out : undefined;
}

// Folds any stray LLM-emitted singular `protocol` string into canonical `protocols[]`.
function normalizeProtocolFields(obj: Record<string, unknown>): void {
  const list = obj.protocols !== undefined ? normalizeProtocolList(obj.protocols) : undefined;
  const single = typeof obj.protocol === 'string' ? obj.protocol.trim() : '';
  delete obj.protocol;
  if (single) {
    obj.protocols = normalizeProtocolList([...(list ?? []), single]);
  } else if (obj.protocols !== undefined) {
    obj.protocols = list;
  }
}

export function normalizeThemeInput(
  raw: unknown,
  fallbackFlat?: { palette?: unknown; colorMode?: unknown },
): { palette?: string; colorMode?: string } | undefined {
  const unwrapped = unwrapJsonValue(raw);
  const out: { palette?: string; colorMode?: string } = {};

  if (typeof unwrapped === 'string') {
    const clean = unwrapped.trim().toLowerCase();
    if (VALID_PALETTES.has(clean)) {
      out.palette = clean;
    } else if (VALID_COLOR_MODES.has(clean)) {
      out.colorMode = clean;
    }
  } else if (unwrapped && typeof unwrapped === 'object' && !Array.isArray(unwrapped)) {
    const rec = unwrapped as Record<string, unknown>;
    const pal = normalizeLowerTrim(rec.palette);
    const mode = normalizeLowerTrim(rec.colorMode ?? rec.color_mode ?? rec.mode);
    if (typeof pal === 'string') out.palette = pal;
    if (typeof mode === 'string') out.colorMode = mode;
  }

  if (fallbackFlat?.palette !== undefined && !out.palette) {
    const pal = normalizeLowerTrim(fallbackFlat.palette);
    if (typeof pal === 'string') out.palette = pal;
  }
  if (fallbackFlat?.colorMode !== undefined && !out.colorMode) {
    const mode = normalizeLowerTrim(fallbackFlat.colorMode);
    if (typeof mode === 'string') out.colorMode = mode;
  }

  return out.palette !== undefined || out.colorMode !== undefined ? out : undefined;
}

function normalizeScopedKpiItem(raw: unknown): unknown {
  const unwrapped = unwrapJsonValue(raw);
  if (typeof unwrapped === 'string') {
    return normalizeMetricName(unwrapped);
  }
  if (!unwrapped || typeof unwrapped !== 'object' || Array.isArray(unwrapped)) return unwrapped;
  const obj = { ...(unwrapped as Record<string, unknown>) };
  if (obj.metric !== undefined) obj.metric = normalizeMetricName(obj.metric);
  if (obj.label !== undefined) obj.label = normalizeOptionalTrim(obj.label);
  if (obj.walletId !== undefined) obj.walletId = normalizeWalletIdRef(obj.walletId);
  if (obj.chain !== undefined) obj.chain = normalizeLowerTrim(obj.chain);
  normalizeProtocolFields(obj);
  if (obj.category !== undefined) obj.category = normalizeLowerTrim(obj.category);
  return obj;
}

function normalizeWatchlistRule(raw: unknown, usedRuleIds: Set<string>): unknown {
  const unwrapped = unwrapJsonValue(raw);
  if (!unwrapped || typeof unwrapped !== 'object' || Array.isArray(unwrapped)) return unwrapped;
  const obj = { ...(unwrapped as Record<string, unknown>) };
  obj.id = allocateUniqueId(sanitizeSlugId(obj.id), 'rule', usedRuleIds);
  if (obj.label !== undefined) obj.label = normalizeOptionalTrim(obj.label);
  if (obj.metric !== undefined) obj.metric = normalizeMetricName(obj.metric);
  if (obj.walletId !== undefined) obj.walletId = normalizeWalletIdRef(obj.walletId);
  if (obj.chain !== undefined) obj.chain = normalizeLowerTrim(obj.chain);
  normalizeProtocolFields(obj);
  if (obj.category !== undefined) obj.category = normalizeLowerTrim(obj.category);
  if (obj.op !== undefined) obj.op = normalizeWatchlistOp(obj.op);
  if (obj.severity !== undefined) obj.severity = normalizeLowerTrim(obj.severity);
  return obj;
}

/**
 * Normalizes LLM-supplied block inputs (auto-generating deterministic IDs when omitted
 * and normalizing casing, stringified fields, and whitespace) before strict
 * `PageSpecV1Schema` validation.
 */
export function normalizeRawPageBlock(
  raw: unknown,
  usedBlockIds: Set<string>,
  options?: { allowExistingId?: boolean },
): unknown {
  const unwrapped = unwrapJsonValue(raw);
  if (!unwrapped || typeof unwrapped !== 'object' || Array.isArray(unwrapped)) return unwrapped;
  const obj = { ...(unwrapped as Record<string, unknown>) };
  const rawTypeKey = typeof obj.type === 'string' ? obj.type.trim().toLowerCase() : '';
  const resolvedType = BLOCK_TYPE_ALIASES[rawTypeKey] ?? rawTypeKey;
  obj.type = resolvedType;

  const prefix =
    (BLOCK_TYPE_PREFIX as Record<string, string | undefined>)[resolvedType] ?? 'block';
  const sanitizedId = sanitizeSlugId(obj.id);
  if (options?.allowExistingId && sanitizedId) {
    obj.id = sanitizedId;
    usedBlockIds.add(sanitizedId);
  } else {
    obj.id = allocateUniqueId(sanitizedId, prefix, usedBlockIds);
  }

  if (obj.title !== undefined) obj.title = normalizeOptionalTrim(obj.title);
  if (obj.walletId !== undefined) obj.walletId = normalizeWalletIdRef(obj.walletId);
  for (const key of LOWER_ENUM_KEYS) {
    if (obj[key] !== undefined) obj[key] = normalizeLowerTrim(obj[key]);
  }

  if (resolvedType === 'kpi-strip') {
    const metrics = unwrapJsonValue(obj.metrics);
    if (Array.isArray(metrics)) {
      obj.metrics = metrics.map(normalizeScopedKpiItem);
    }
  } else if (resolvedType === 'holdings-table') {
    if (obj.symbol !== undefined) obj.symbol = normalizeOptionalTrim(obj.symbol);
    normalizeProtocolFields(obj);
    if (obj.excludeSymbols !== undefined) {
      const cleaned = normalizeSymbolList(obj.excludeSymbols);
      obj.excludeSymbols = Array.isArray(cleaned) && cleaned.length > 0 ? cleaned : undefined;
    }
  } else if (resolvedType === 'allocation-breakdown') {
    normalizeProtocolFields(obj);
  } else if (resolvedType === 'wallet-compare') {
    if (obj.firstWalletId !== undefined) obj.firstWalletId = normalizeWalletIdRef(obj.firstWalletId);
    if (obj.secondWalletId !== undefined) {
      obj.secondWalletId = normalizeWalletIdRef(obj.secondWalletId);
    }
  } else if (resolvedType === 'watchlist-rules') {
    const rules = unwrapJsonValue(obj.rules);
    if (Array.isArray(rules)) {
      const usedRuleIds = new Set<string>();
      obj.rules = rules.map((rule) => normalizeWatchlistRule(rule, usedRuleIds));
    }
  } else if (resolvedType === 'market-benchmark') {
    if (obj.symbols !== undefined) obj.symbols = normalizeSymbolList(obj.symbols);
  } else if (resolvedType === 'token-chart') {
    const rawSym = obj.symbol ?? (Array.isArray(obj.symbols) ? obj.symbols[0] : undefined);
    if (rawSym !== undefined) obj.symbol = normalizeSymbolToken(rawSym);
    delete obj.symbols;
  }

  return obj;
}

export function normalizeRawPageBlocks(
  rawBlocks: readonly unknown[],
  reservedIds: Iterable<string> = [],
): unknown[] {
  const used = new Set<string>(reservedIds);
  return rawBlocks.map((block) => normalizeRawPageBlock(block, used));
}

export interface NormalizedToolWalletEntry {
  id?: string;
  wallet: string;
  label?: string;
}

/**
 * Normalizes wallet arrays supplied by LLM tools: accepts omitted, `[]`, bare address/ENS
 * strings, or `{ id?, wallet?, address?, label? }` objects.
 */
export function normalizeWalletInputsRaw(raw: unknown): NormalizedToolWalletEntry[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  const unwrapped = unwrapJsonValue(raw);
  if (!Array.isArray(unwrapped)) return undefined;
  if (unwrapped.length === 0) return [];

  const out: NormalizedToolWalletEntry[] = [];
  for (const item of unwrapped) {
    if (out.length >= MAX_PAGE_WALLETS) break;
    if (typeof item === 'string') {
      const target = item.trim();
      if (target) out.push({ wallet: target });
      continue;
    }
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const rec = item as Record<string, unknown>;
      const target =
        typeof rec.wallet === 'string' && rec.wallet.trim()
          ? rec.wallet.trim()
          : typeof rec.address === 'string' && rec.address.trim()
            ? rec.address.trim()
            : '';
      if (!target) continue;
      const id = sanitizeSlugId(rec.id) ?? undefined;
      const label =
        typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim() : undefined;
      out.push({
        ...(id ? { id } : {}),
        wallet: target,
        ...(label ? { label } : {}),
      });
    }
  }
  return out;
}

export function normalizeCreatePageInput(raw: Record<string, unknown>): {
  pageId?: string;
  replaceActive?: boolean;
  templateId?: string;
  title?: string;
  subtitle?: string;
  theme?: { palette?: string; colorMode?: string };
  hero?: Record<string, unknown>;
  wallets?: NormalizedToolWalletEntry[];
  blocks?: unknown[];
  narrativeMarkdown?: string;
} {
  const wallets = normalizeWalletInputsRaw(raw.wallets);
  const rawBlocks = unwrapJsonValue(raw.blocks);
  const blocks = Array.isArray(rawBlocks) ? normalizeRawPageBlocks(rawBlocks) : undefined;
  const theme = normalizeThemeInput(raw.theme, {
    palette: raw.palette,
    colorMode: raw.colorMode ?? raw.color_mode,
  });

  const rawHero = unwrapJsonValue(raw.hero);
  let hero: Record<string, unknown> | undefined;
  if (rawHero && typeof rawHero === 'object' && !Array.isArray(rawHero)) {
    const h = { ...(rawHero as Record<string, unknown>) };
    if (h.mode !== undefined) h.mode = normalizeLowerTrim(h.mode);
    if (h.scope !== undefined) h.scope = normalizeLowerTrim(h.scope);
    hero = h;
  }

  return {
    ...(typeof raw.pageId === 'string' && raw.pageId.trim() ? { pageId: raw.pageId.trim() } : {}),
    ...(typeof raw.replaceActive === 'boolean' ? { replaceActive: raw.replaceActive } : {}),
    ...(typeof raw.templateId === 'string' && raw.templateId.trim()
      ? { templateId: raw.templateId.trim().toLowerCase() }
      : {}),
    ...(typeof raw.title === 'string' && raw.title.trim() ? { title: raw.title.trim() } : {}),
    ...(typeof raw.subtitle === 'string' ? { subtitle: raw.subtitle.trim() } : {}),
    ...(theme ? { theme } : {}),
    ...(hero ? { hero } : {}),
    ...(wallets !== undefined ? { wallets } : {}),
    ...(blocks ? { blocks } : {}),
    ...(typeof raw.narrativeMarkdown === 'string' && raw.narrativeMarkdown.trim()
      ? { narrativeMarkdown: raw.narrativeMarkdown.trim() }
      : {}),
  };
}

/**
 * Normalizes `patch_portfolio_page` ops: unwraps JSON-stringified ops/blocks, maps
 * shorthand `set_theme` -> `set_meta`, lifts flat `palette`/`colorMode` into `set_meta.theme`,
 * and auto-generates/sanitizes block/wallet IDs.
 */
export function normalizePatchOps(
  rawOps: unknown,
  existingBlockIds: Iterable<string> = [],
): unknown[] {
  const unwrappedOps = unwrapJsonValue(rawOps);
  const opList = Array.isArray(unwrappedOps)
    ? unwrappedOps
    : unwrappedOps && typeof unwrappedOps === 'object'
      ? [unwrappedOps]
      : [];

  const usedBlockIds = new Set<string>(existingBlockIds);
  const normalized: unknown[] = [];

  for (const item of opList) {
    const unwrapped = unwrapJsonValue(item);
    if (!unwrapped || typeof unwrapped !== 'object' || Array.isArray(unwrapped)) {
      normalized.push(unwrapped);
      continue;
    }
    const rec = { ...(unwrapped as Record<string, unknown>) };
    const rawOpName = typeof rec.op === 'string' ? rec.op.trim().toLowerCase() : '';
    const opName = rawOpName === 'set_theme' ? 'set_meta' : rawOpName;

    if (opName === 'set_meta') {
      const theme = normalizeThemeInput(rec.theme, {
        palette: rec.palette,
        colorMode: rec.colorMode ?? rec.color_mode,
      });
      const rawHero = unwrapJsonValue(rec.hero);
      const out: Record<string, unknown> = { op: 'set_meta' };
      if (typeof rec.title === 'string' && rec.title.trim()) out.title = rec.title.trim();
      if (rec.subtitle === null) out.subtitle = null;
      else if (typeof rec.subtitle === 'string') out.subtitle = rec.subtitle.trim();
      if (theme) out.theme = theme;
      if (rawHero && typeof rawHero === 'object' && !Array.isArray(rawHero)) {
        const h = { ...(rawHero as Record<string, unknown>) };
        if (h.mode !== undefined) h.mode = normalizeLowerTrim(h.mode);
        if (h.scope !== undefined) h.scope = normalizeLowerTrim(h.scope);
        out.hero = h;
      }
      normalized.push(out);
      continue;
    }

    if (opName === 'upsert_block') {
      const out: Record<string, unknown> = {
        op: 'upsert_block',
        block: normalizeRawPageBlock(rec.block, usedBlockIds, { allowExistingId: true }),
      };
      if (typeof rec.index === 'number') out.index = rec.index;
      normalized.push(out);
      continue;
    }

    if (opName === 'remove_block') {
      const targetId = rec.blockId ?? rec.id;
      normalized.push({
        op: 'remove_block',
        blockId: sanitizeSlugId(targetId) ?? targetId,
      });
      continue;
    }

    if (opName === 'upsert_wallet') {
      const out: Record<string, unknown> = {
        op: 'upsert_wallet',
        id: sanitizeSlugId(rec.id) ?? rec.id,
      };
      if (typeof rec.wallet === 'string' && rec.wallet.trim()) out.wallet = rec.wallet.trim();
      if (typeof rec.address === 'string' && rec.address.trim()) out.address = rec.address.trim();
      if (rec.label === null) out.label = null;
      else if (typeof rec.label === 'string') out.label = rec.label.trim();
      normalized.push(out);
      continue;
    }

    if (opName === 'remove_wallet') {
      const targetId = rec.walletId ?? rec.id;
      normalized.push({
        op: 'remove_wallet',
        walletId: sanitizeSlugId(targetId) ?? targetId,
      });
      continue;
    }

    if (opName === 'reorder_blocks') {
      const ids = unwrapJsonValue(rec.blockIds);
      normalized.push({
        op: 'reorder_blocks',
        blockIds: Array.isArray(ids) ? ids.map((id) => sanitizeSlugId(id) ?? id) : ids,
      });
      continue;
    }

    normalized.push(rec);
  }

  return normalized;
}

export function sanitizeToolEntityId(raw: unknown): string | undefined {
  return sanitizeSlugId(raw) ?? undefined;
}
