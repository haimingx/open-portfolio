import { z } from 'zod';
import { BLOCK_META } from './block-meta';
import {
  ASSET_CATEGORIES,
  ETH_ADDRESS_RE,
  KPI_METRICS,
  MAX_PAGE_BLOCKS,
  MAX_PAGE_WALLETS,
  MAX_PATCH_OPS,
  MAX_SCOPED_PROTOCOLS,
  MAX_TOTAL_NARRATIVE_CHARS,
  PAGE_COLOR_MODES,
  PAGE_PALETTES,
  SCOPED_KPI_METRICS,
  type PageBlockType,
  type PageVisibility,
} from './constants';

// Re-exported for untouched Drizzle schema (lib/db/schema.ts).
export type { PageVisibility };

const ID_RE = /^[a-z0-9_-]{1,32}$/;
const CHAIN_ID_RE = /^[a-z0-9_-]{1,24}$/;

// Defense-in-depth: SafeMarkdown already ignores raw HTML, but reject dangerous HTML tags and inline event handlers at write time.
export const FORBIDDEN_HTML_RE =
  /<\s*\/?\s*(?:script|iframe|object|embed|style|svg|img|form|input|link|meta|textarea|button|base|applet)\b|<\s*[a-z][^>]*\son[a-z]+\s*=/i;

export const safeSpecText = (label: string, max: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((v) => !FORBIDDEN_HTML_RE.test(v), `Raw HTML tags are not permitted in ${label}.`);

const safeText = safeSpecText;

export const PageThemeSchema = z.object({
  palette: z.enum(PAGE_PALETTES).default('vivid'),
  colorMode: z.enum(PAGE_COLOR_MODES).default('auto'),
});
export type PageTheme = z.infer<typeof PageThemeSchema>;

export const PageWalletSchema = z.object({
  id: z.string().regex(ID_RE),
  // Always stored canonicalized lowercase 0x address (resolved from ENS on write).
  address: z
    .string()
    .regex(ETH_ADDRESS_RE)
    .transform((v) => v.toLowerCase()),
  ensName: z.string().trim().min(1).max(80).nullable().optional(),
  label: safeText('wallet labels', 40).optional(),
});
export type PageWallet = z.infer<typeof PageWalletSchema>;

export const PageHeroSchema = z.object({
  mode: z.enum(['value', 'story', 'compare', 'minimal']).default('value'),
  scope: z.enum(['combined', 'primary']).default('combined'),
  showCurve: z.boolean().default(true),
});
export type PageHero = z.infer<typeof PageHeroSchema>;

const WalletScopeRefSchema = z.string().regex(ID_RE).default('all');
const OptionalWalletScopeRefSchema = z.string().regex(ID_RE).optional();
const ChainFilterSchema = z.string().trim().toLowerCase().regex(CHAIN_ID_RE).optional();
const SymbolTokenRe = /^[A-Z0-9._-]{1,16}$/;
const ScopedProtocolsSchema = z
  .array(safeText('protocol filters', 40))
  .min(1)
  .max(MAX_SCOPED_PROTOCOLS)
  .transform((list) => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of list) {
      const key = item.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  })
  .optional();

export const BlockSpanSchema = z.enum(['full', 'half']).optional();
export type BlockSpan = 'full' | 'half';

const BlockBase = {
  id: z.string().regex(ID_RE),
  title: safeText('block titles', 64).optional(),
};

export const KpiMetricObjectSchema = z.object({
  metric: z.enum(SCOPED_KPI_METRICS),
  label: safeText('KPI labels', 36).optional(),
  walletId: OptionalWalletScopeRefSchema,
  chain: ChainFilterSchema,
  protocols: ScopedProtocolsSchema,
  category: z.enum(ASSET_CATEGORIES).optional(),
});
export type KpiMetricObject = z.infer<typeof KpiMetricObjectSchema>;

export const KpiMetricItemSchema = z.union([z.enum(KPI_METRICS), KpiMetricObjectSchema]);
export type KpiMetricItem = z.infer<typeof KpiMetricItemSchema>;

export const KpiStripBlockSchema = z.object({
  ...BlockBase,
  type: z.literal('kpi-strip'),
  walletId: WalletScopeRefSchema,
  metrics: z.array(KpiMetricItemSchema).min(2).max(4),
  span: BlockSpanSchema,
});
export type KpiStripBlock = z.infer<typeof KpiStripBlockSchema>;

export const ChainStrataBlockSchema = z.object({
  ...BlockBase,
  type: z.literal('chain-strata'),
  walletId: WalletScopeRefSchema,
  variant: z.enum(['layers', 'story', 'bar']).default('layers'),
  maxChains: z.number().int().min(3).max(12).optional(),
});
export type ChainStrataBlock = z.infer<typeof ChainStrataBlockSchema>;

export const TrendChartBlockSchema = z.object({
  ...BlockBase,
  type: z.literal('trend-chart'),
  walletId: WalletScopeRefSchema,
  span: BlockSpanSchema,
});
export type TrendChartBlock = z.infer<typeof TrendChartBlockSchema>;

export const HOLDINGS_SORT_BY = ['usd', 'share', 'price', 'name'] as const;
export type HoldingsSortBy = (typeof HOLDINGS_SORT_BY)[number];

export const HoldingsTableBlockSchema = z.object({
  ...BlockBase,
  type: z.literal('holdings-table'),
  walletId: WalletScopeRefSchema,
  kind: z.enum(['all', 'tokens', 'positions']).default('all'),
  chain: ChainFilterSchema,
  symbol: z.string().trim().min(1).max(32).optional(),
  protocols: ScopedProtocolsSchema,
  category: z.enum(ASSET_CATEGORIES).optional(),
  excludeSymbols: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(20)
        .transform((s) => s.toUpperCase()),
    )
    .max(10)
    .optional(),
  sortBy: z.enum(HOLDINGS_SORT_BY).default('usd'),
  filter: z.enum(['all', 'unpriced', 'dust']).default('all'),
  minUsd: z.number().min(0).max(1e9).optional(),
  merge: z.boolean().default(true),
  limit: z.number().int().min(1).max(25).default(10),
});
export type HoldingsTableBlock = z.infer<typeof HoldingsTableBlockSchema>;

export const DefiRiskBlockSchema = z.object({
  ...BlockBase,
  type: z.literal('defi-risk'),
  walletId: WalletScopeRefSchema,
  chain: ChainFilterSchema,
  showHealthySummary: z.boolean().default(true),
});
export type DefiRiskBlock = z.infer<typeof DefiRiskBlockSchema>;

export const WalletCompareBlockSchema = z.object({
  ...BlockBase,
  type: z.literal('wallet-compare'),
  firstWalletId: z.string().regex(ID_RE),
  secondWalletId: z.string().regex(ID_RE),
});
export type WalletCompareBlock = z.infer<typeof WalletCompareBlockSchema>;

export const NarrativeBlockSchema = z.object({
  ...BlockBase,
  type: z.literal('narrative'),
  tone: z.enum(['editorial', 'callout']).default('editorial'),
  markdown: z
    .string()
    .trim()
    .min(1)
    .max(2400)
    .refine(
      (v) => !FORBIDDEN_HTML_RE.test(v),
      'Raw HTML tags are not permitted in narrative blocks.',
    ),
  span: BlockSpanSchema,
});
export type NarrativeBlock = z.infer<typeof NarrativeBlockSchema>;

export const AllocationBreakdownBlockSchema = z.object({
  ...BlockBase,
  type: z.literal('allocation-breakdown'),
  walletId: WalletScopeRefSchema,
  groupBy: z.enum(['chain', 'asset', 'category', 'protocol', 'wallet']),
  display: z.enum(['bars', 'strata', 'list']).default('bars'),
  kind: z.enum(['all', 'tokens', 'positions']).default('all'),
  chain: ChainFilterSchema,
  protocols: ScopedProtocolsSchema,
  topN: z.number().int().min(3).max(12).default(6),
  span: BlockSpanSchema,
});
export type AllocationBreakdownBlock = z.infer<typeof AllocationBreakdownBlockSchema>;

export const WATCHLIST_OPS = ['>=', '<=', '>', '<'] as const;
export type WatchlistOp = (typeof WATCHLIST_OPS)[number];

export const WatchlistRuleSchema = z.object({
  id: z.string().regex(ID_RE),
  label: safeText('watchlist rule labels', 64),
  metric: z.enum(SCOPED_KPI_METRICS),
  walletId: OptionalWalletScopeRefSchema,
  chain: ChainFilterSchema,
  protocols: ScopedProtocolsSchema,
  category: z.enum(ASSET_CATEGORIES).optional(),
  op: z.enum(WATCHLIST_OPS),
  target: z.number().finite().min(-1e9).max(1e12),
  severity: z.enum(['warn', 'critical']).default('warn'),
});
export type WatchlistRule = z.infer<typeof WatchlistRuleSchema>;

export const WatchlistRulesBlockSchema = z.object({
  ...BlockBase,
  type: z.literal('watchlist-rules'),
  rules: z.array(WatchlistRuleSchema).min(1).max(6),
  span: BlockSpanSchema,
});
export type WatchlistRulesBlock = z.infer<typeof WatchlistRulesBlockSchema>;

export const ActivityFeedBlockSchema = z.object({
  ...BlockBase,
  type: z.literal('activity-feed'),
  walletId: WalletScopeRefSchema,
  chain: ChainFilterSchema,
  direction: z.enum(['all', 'in', 'out']).default('all'),
  minUsd: z.number().min(0).max(1e9).optional(),
  limit: z.number().int().min(1).max(15).default(8),
  span: BlockSpanSchema,
});
export type ActivityFeedBlock = z.infer<typeof ActivityFeedBlockSchema>;

export const MarketBenchmarkBlockSchema = z.object({
  ...BlockBase,
  type: z.literal('market-benchmark'),
  symbols: z
    .array(
      z
        .string()
        .trim()
        .transform((s) => s.replace(/^\$/, '').toUpperCase())
        .pipe(z.string().regex(SymbolTokenRe, 'Invalid benchmark token symbol.')),
    )
    .min(1)
    .max(4)
    .transform((list) => [...new Set(list)]),
  includeTrend: z.boolean().default(true),
  span: BlockSpanSchema,
});
export type MarketBenchmarkBlock = z.infer<typeof MarketBenchmarkBlockSchema>;

export const TokenChartBlockSchema = z.object({
  ...BlockBase,
  type: z.literal('token-chart'),
  symbol: z
    .string()
    .trim()
    .transform((s) => s.replace(/^\$/, '').toUpperCase())
    .pipe(z.string().regex(SymbolTokenRe, 'Invalid token chart symbol.')),
  span: BlockSpanSchema,
});
export type TokenChartBlock = z.infer<typeof TokenChartBlockSchema>;

export const PageBlockSchema = z.discriminatedUnion('type', [
  KpiStripBlockSchema,
  ChainStrataBlockSchema,
  TrendChartBlockSchema,
  HoldingsTableBlockSchema,
  DefiRiskBlockSchema,
  WalletCompareBlockSchema,
  NarrativeBlockSchema,
  AllocationBreakdownBlockSchema,
  WatchlistRulesBlockSchema,
  ActivityFeedBlockSchema,
  MarketBenchmarkBlockSchema,
  TokenChartBlockSchema,
]);
export type PageBlock = z.infer<typeof PageBlockSchema>;

// Derives a JSON-Schema-safe (transform-free, optional-defaults) input schema from a canonical block schema.
function deriveToolObject(
  strictSchema: z.ZodObject<z.ZodRawShape>,
  overrides: Record<string, z.ZodType> = {},
) {
  const nextShape: Record<string, z.ZodType> = {};
  for (const [key, field] of Object.entries(strictSchema.shape)) {
    if (key in overrides) {
      nextShape[key] = overrides[key];
    } else if (field instanceof z.ZodDefault) {
      nextShape[key] = (field.unwrap() as z.ZodType).optional();
    } else {
      nextShape[key] = field as z.ZodType;
    }
  }
  return z.object(nextShape);
}

/**
 * JSON-Schema-safe block input union derived directly from canonical `PageBlockSchema`
 * members so LLM tools never duplicate block field definitions and emit real enum values.
 */
export function buildToolPageBlockInputSchema() {
  const optionalId = z.string().trim().min(1).max(48).optional();
  const optionalChain = z.string().trim().min(1).max(24).optional();
  const optionalProtocols = z
    .array(safeText('protocol filters', 40))
    .max(MAX_SCOPED_PROTOCOLS)
    .optional();
  const optionalSpan = z
    .enum(['full', 'half'])
    .optional()
    .describe('Layout width: "full" (default) or "half" to pair 2 consecutive blocks side-by-side.');

  const commonOverrides = {
    id: optionalId.describe('Optional lowercase block ID; auto-generated if omitted.'),
    walletId: optionalId,
    chain: optionalChain,
    protocols: optionalProtocols,
    span: optionalSpan,
  };

  const toolKpiMetricItem = z.union([
    z.enum(KPI_METRICS),
    deriveToolObject(KpiMetricObjectSchema, {
      walletId: optionalId,
      chain: optionalChain,
      protocols: optionalProtocols,
    }),
  ]);

  const toolWatchlistRule = deriveToolObject(WatchlistRuleSchema, {
    id: optionalId.describe('Optional rule ID; auto-generated if omitted.'),
    walletId: optionalId,
    chain: optionalChain,
    protocols: optionalProtocols,
  });

  const strictMembers = [
    KpiStripBlockSchema,
    ChainStrataBlockSchema,
    TrendChartBlockSchema,
    HoldingsTableBlockSchema,
    DefiRiskBlockSchema,
    WalletCompareBlockSchema,
    NarrativeBlockSchema,
    AllocationBreakdownBlockSchema,
    WatchlistRulesBlockSchema,
    ActivityFeedBlockSchema,
    MarketBenchmarkBlockSchema,
    TokenChartBlockSchema,
  ] as const;

  const perBlockOverrides: Record<string, Record<string, z.ZodType>> = {
    'kpi-strip': { metrics: z.array(toolKpiMetricItem).min(2).max(4) },
    'holdings-table': { excludeSymbols: z.array(z.string().trim().min(1).max(20)).max(10).optional() },
    'wallet-compare': {
      firstWalletId: z.string().trim().min(1).max(32),
      secondWalletId: z.string().trim().min(1).max(32),
    },
    'watchlist-rules': { rules: z.array(toolWatchlistRule).min(1).max(6) },
    'market-benchmark': { symbols: z.array(z.string().trim().min(1).max(20)).min(1).max(4) },
    'token-chart': { symbol: z.string().trim().min(1).max(20) },
  };

  return z.discriminatedUnion(
    'type',
    strictMembers.map((member) => {
      const typeVal = (member.shape.type as z.ZodLiteral<string>).value;
      const overrides: Record<string, z.ZodType> = {};
      for (const [k, v] of Object.entries(commonOverrides)) {
        if (k in member.shape) overrides[k] = v;
      }
      Object.assign(overrides, perBlockOverrides[typeVal] ?? {});
      return deriveToolObject(member, overrides);
    }) as [z.ZodObject<Record<string, z.ZodType>>, ...z.ZodObject<Record<string, z.ZodType>>[]],
  );
}

export const PageSpecV1Schema = z
  .object({
    schemaVersion: z.literal(1),
    title: safeText('page titles', 80),
    subtitle: safeText('page subtitles', 180, 0)
      .transform((v) => (v.length ? v : undefined))
      .optional(),
    theme: PageThemeSchema.default({ palette: 'vivid', colorMode: 'auto' }),
    wallets: z.array(PageWalletSchema).min(0).max(MAX_PAGE_WALLETS).default([]),
    hero: PageHeroSchema.default({ mode: 'value', scope: 'combined', showCurve: true }),
    blocks: z.array(PageBlockSchema).min(1).max(MAX_PAGE_BLOCKS),
  })
  .superRefine((spec, ctx) => {
    const walletIds = new Set<string>();
    const addresses = new Set<string>();

    for (const [i, w] of spec.wallets.entries()) {
      if (w.id === 'all') {
        ctx.addIssue({
          code: 'custom',
          path: ['wallets', i, 'id'],
          message: '"all" is reserved.',
        });
      }
      if (walletIds.has(w.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['wallets', i, 'id'],
          message: `Duplicate wallet id "${w.id}".`,
        });
      }
      if (addresses.has(w.address)) {
        ctx.addIssue({
          code: 'custom',
          path: ['wallets', i, 'address'],
          message: `Duplicate wallet address "${w.address}".`,
        });
      }
      walletIds.add(w.id);
      addresses.add(w.address);
    }

    const hasBoundWallets = spec.wallets.length > 0;
    const blockIds = new Set<string>();
    const countsByType = new Map<PageBlockType, number>();
    let narrativeChars = 0;

    for (const [i, b] of spec.blocks.entries()) {
      if (blockIds.has(b.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['blocks', i, 'id'],
          message: `Duplicate block id "${b.id}".`,
        });
      }
      blockIds.add(b.id);
      countsByType.set(b.type, (countsByType.get(b.type) ?? 0) + 1);

      if (hasBoundWallets && 'walletId' in b && b.walletId !== 'all' && !walletIds.has(b.walletId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['blocks', i, 'walletId'],
          message: `Unknown walletId "${b.walletId}".`,
        });
      }
      if (b.type === 'kpi-strip') {
        for (const [mIdx, item] of b.metrics.entries()) {
          if (
            hasBoundWallets &&
            typeof item !== 'string' &&
            item.walletId &&
            item.walletId !== 'all' &&
            !walletIds.has(item.walletId)
          ) {
            ctx.addIssue({
              code: 'custom',
              path: ['blocks', i, 'metrics', mIdx, 'walletId'],
              message: `Unknown walletId "${item.walletId}".`,
            });
          }
        }
      }
      if (b.type === 'watchlist-rules') {
        const ruleIds = new Set<string>();
        for (const [rIdx, rule] of b.rules.entries()) {
          if (ruleIds.has(rule.id)) {
            ctx.addIssue({
              code: 'custom',
              path: ['blocks', i, 'rules', rIdx, 'id'],
              message: `Duplicate watchlist rule id "${rule.id}".`,
            });
          }
          ruleIds.add(rule.id);
          if (
            hasBoundWallets &&
            rule.walletId &&
            rule.walletId !== 'all' &&
            !walletIds.has(rule.walletId)
          ) {
            ctx.addIssue({
              code: 'custom',
              path: ['blocks', i, 'rules', rIdx, 'walletId'],
              message: `Unknown walletId "${rule.walletId}".`,
            });
          }
        }
      }
      if (b.type === 'wallet-compare') {
        if (hasBoundWallets && (!walletIds.has(b.firstWalletId) || !walletIds.has(b.secondWalletId))) {
          ctx.addIssue({
            code: 'custom',
            path: ['blocks', i],
            message: 'Compare wallet IDs must exist in wallets[].',
          });
        }
        if (b.firstWalletId === b.secondWalletId) {
          ctx.addIssue({
            code: 'custom',
            path: ['blocks', i],
            message: 'Cannot compare a wallet against itself.',
          });
        }
      }
      if (b.type === 'narrative') narrativeChars += b.markdown.length;
    }

    for (const [blockType, count] of countsByType) {
      const cap = BLOCK_META[blockType].maxPerPage;
      if (cap !== undefined && count > cap) {
        ctx.addIssue({
          code: 'custom',
          path: ['blocks'],
          message: `At most ${cap} ${blockType} ${cap === 1 ? 'block' : 'blocks'} per page.`,
        });
      }
    }
    if (narrativeChars > MAX_TOTAL_NARRATIVE_CHARS) {
      ctx.addIssue({
        code: 'custom',
        path: ['blocks'],
        message: `Total narrative length exceeds ${MAX_TOTAL_NARRATIVE_CHARS} chars.`,
      });
    }
  });

export type PageSpecV1 = z.infer<typeof PageSpecV1Schema>;

export const PagePatchOpSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('set_meta'),
    title: safeText('page titles', 80).optional(),
    subtitle: safeText('page subtitles', 180, 0).nullable().optional(),
    theme: PageThemeSchema.partial().optional(),
    hero: PageHeroSchema.partial().optional(),
  }),
  z.object({
    op: z.literal('upsert_wallet'),
    id: z.string().regex(ID_RE),
    address: z
      .string()
      .regex(ETH_ADDRESS_RE)
      .transform((v) => v.toLowerCase()),
    ensName: z.string().trim().min(1).max(80).nullable().optional(),
    label: safeText('wallet labels', 40).nullable().optional(),
  }),
  z.object({
    op: z.literal('remove_wallet'),
    walletId: z.string().regex(ID_RE),
  }),
  z.object({
    op: z.literal('upsert_block'),
    block: PageBlockSchema,
    index: z.number().int().min(0).max(MAX_PAGE_BLOCKS).optional(),
  }),
  z.object({
    op: z.literal('remove_block'),
    blockId: z.string().regex(ID_RE),
  }),
  z.object({
    op: z.literal('reorder_blocks'),
    blockIds: z.array(z.string().regex(ID_RE)).min(1).max(MAX_PAGE_BLOCKS),
  }),
]);
export type PagePatchOp = z.infer<typeof PagePatchOpSchema>;

export const PagePatchOpsArraySchema = z.array(PagePatchOpSchema).min(1).max(MAX_PATCH_OPS);

export type ApplyPagePatchResult =
  | { ok: true; spec: PageSpecV1 }
  | { ok: false; errors: string[] };

function formatIssues(issues: readonly z.core.$ZodIssue[]): string[] {
  return issues.map((issue) => {
    const path = issue.path.length ? `${issue.path.join('.')}: ` : '';
    return `${path}${issue.message}`;
  });
}

// Pure atomic patch application: returns either a fully validated PageSpecV1 or explicit errors without mutating the input spec.
export function applyPagePatchOps(
  currentSpec: PageSpecV1,
  rawOps: readonly PagePatchOp[],
): ApplyPagePatchResult {
  const parsedOps = PagePatchOpsArraySchema.safeParse(rawOps);
  if (!parsedOps.success) {
    return { ok: false, errors: formatIssues(parsedOps.error.issues) };
  }

  let title = currentSpec.title;
  let subtitle = currentSpec.subtitle;
  let theme: PageTheme = { ...currentSpec.theme };
  let hero: PageHero = { ...currentSpec.hero };
  let wallets: PageWallet[] = currentSpec.wallets.map((w) => ({ ...w }));
  let blocks: PageBlock[] = currentSpec.blocks.map((b) => ({ ...b }));

  for (const op of parsedOps.data) {
    switch (op.op) {
      case 'set_meta': {
        if (op.title !== undefined) title = op.title;
        if (op.subtitle !== undefined) {
          subtitle = op.subtitle && op.subtitle.length > 0 ? op.subtitle : undefined;
        }
        if (op.theme) {
          theme = { ...theme, ...op.theme };
        }
        if (op.hero) {
          hero = { ...hero, ...op.hero };
        }
        break;
      }
      case 'upsert_wallet': {
        const nextWallet: PageWallet = {
          id: op.id,
          address: op.address,
          ...(op.ensName !== undefined ? { ensName: op.ensName } : {}),
          ...(op.label ? { label: op.label } : {}),
        };
        const existingIdx = wallets.findIndex((w) => w.id === op.id);
        if (existingIdx >= 0) {
          const prev = wallets[existingIdx];
          wallets[existingIdx] = {
            id: op.id,
            address: op.address,
            ...(op.ensName !== undefined
              ? { ensName: op.ensName }
              : prev.ensName !== undefined
                ? { ensName: prev.ensName }
                : {}),
            ...(op.label === null
              ? {}
              : op.label !== undefined
                ? { label: op.label }
                : prev.label !== undefined
                  ? { label: prev.label }
                  : {}),
          };
        } else {
          wallets = [...wallets, nextWallet];
        }
        break;
      }
      case 'remove_wallet': {
        const idx = wallets.findIndex((w) => w.id === op.walletId);
        if (idx < 0) {
          return { ok: false, errors: [`Wallet "${op.walletId}" not found.`] };
        }
        wallets = wallets.filter((w) => w.id !== op.walletId);
        break;
      }
      case 'upsert_block': {
        const existingIdx = blocks.findIndex((b) => b.id === op.block.id);
        if (existingIdx >= 0) {
          if (op.index !== undefined) {
            const without = blocks.filter((b) => b.id !== op.block.id);
            const targetIdx = Math.max(0, Math.min(op.index, without.length));
            without.splice(targetIdx, 0, op.block);
            blocks = without;
          } else {
            blocks = blocks.map((b, i) => (i === existingIdx ? op.block : b));
          }
        } else {
          const nextBlocks = [...blocks];
          const targetIdx =
            op.index !== undefined
              ? Math.max(0, Math.min(op.index, nextBlocks.length))
              : nextBlocks.length;
          nextBlocks.splice(targetIdx, 0, op.block);
          blocks = nextBlocks;
        }
        break;
      }
      case 'remove_block': {
        const exists = blocks.some((b) => b.id === op.blockId);
        if (!exists) {
          return { ok: false, errors: [`Block "${op.blockId}" not found.`] };
        }
        blocks = blocks.filter((b) => b.id !== op.blockId);
        break;
      }
      case 'reorder_blocks': {
        if (op.blockIds.length !== blocks.length) {
          return {
            ok: false,
            errors: [
              `reorder_blocks must list all ${blocks.length} existing block IDs (received ${op.blockIds.length}).`,
            ],
          };
        }
        const byId = new Map(blocks.map((b) => [b.id, b]));
        const seen = new Set<string>();
        const reordered: PageBlock[] = [];
        for (const id of op.blockIds) {
          if (seen.has(id)) {
            return { ok: false, errors: [`Duplicate block id "${id}" in reorder_blocks.`] };
          }
          const found = byId.get(id);
          if (!found) {
            return { ok: false, errors: [`Unknown block id "${id}" in reorder_blocks.`] };
          }
          seen.add(id);
          reordered.push(found);
        }
        blocks = reordered;
        break;
      }
    }
  }

  const candidate = {
    schemaVersion: 1 as const,
    title,
    ...(subtitle ? { subtitle } : {}),
    theme,
    wallets,
    hero,
    blocks,
  };

  const validated = PageSpecV1Schema.safeParse(candidate);
  if (!validated.success) {
    return { ok: false, errors: formatIssues(validated.error.issues) };
  }
  return { ok: true, spec: validated.data };
}
