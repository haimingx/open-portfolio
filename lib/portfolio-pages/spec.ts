import { z } from 'zod';

const ID_RE = /^[a-z0-9_-]{1,32}$/;
const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const CHAIN_ID_RE = /^[a-z0-9_-]{1,24}$/;

// Defense-in-depth: SafeMarkdown already ignores raw HTML, but reject dangerous HTML tags and inline event handlers at write time.
export const FORBIDDEN_HTML_RE =
  /<\s*\/?\s*(?:script|iframe|object|embed|style|svg|img|form|input|link|meta|textarea|button|base|applet)\b|<\s*[a-z][^>]*\son[a-z]+\s*=/i;

export const PAGE_PALETTES = ['vivid', 'soft', 'fade', 'blend', 'mono'] as const;
export type PagePalette = (typeof PAGE_PALETTES)[number];

export const PAGE_COLOR_MODES = ['auto', 'light', 'dark'] as const;
export type PageColorMode = (typeof PAGE_COLOR_MODES)[number];

export const PAGE_VISIBILITIES = ['draft', 'unlisted', 'public'] as const;
export type PageVisibility = (typeof PAGE_VISIBILITIES)[number];

export const KPI_METRICS = [
  'total_net_worth',
  'total_debt',
  'chain_count',
  'token_count',
  'position_count',
  'top_holding_share',
  'top_chain_share',
  'stablecoin_share',
  'lowest_health_factor',
  'seven_day_change_pct',
  'wallet_age',
] as const;
export type KpiMetric = (typeof KPI_METRICS)[number];

export const MAX_PAGE_WALLETS = 3;
export const MAX_PAGE_BLOCKS = 8;
export const MAX_TOTAL_NARRATIVE_CHARS = 6000;
export const MAX_TREND_BLOCKS = 2;
export const MAX_PATCH_OPS = 12;

const safeText = (label: string, max: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((v) => !FORBIDDEN_HTML_RE.test(v), `Raw HTML tags are not permitted in ${label}.`);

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

const BlockBase = {
  id: z.string().regex(ID_RE),
  title: safeText('block titles', 64).optional(),
};

export const KpiStripBlockSchema = z.object({
  ...BlockBase,
  type: z.literal('kpi-strip'),
  walletId: WalletScopeRefSchema,
  metrics: z.array(z.enum(KPI_METRICS)).min(2).max(4),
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
});
export type TrendChartBlock = z.infer<typeof TrendChartBlockSchema>;

export const HoldingsTableBlockSchema = z.object({
  ...BlockBase,
  type: z.literal('holdings-table'),
  walletId: WalletScopeRefSchema,
  kind: z.enum(['all', 'tokens', 'positions']).default('all'),
  chain: z.string().trim().toLowerCase().regex(CHAIN_ID_RE).optional(),
  symbol: z.string().trim().min(1).max(32).optional(),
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
  chain: z.string().trim().toLowerCase().regex(CHAIN_ID_RE).optional(),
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
});
export type NarrativeBlock = z.infer<typeof NarrativeBlockSchema>;

export const PageBlockSchema = z.discriminatedUnion('type', [
  KpiStripBlockSchema,
  ChainStrataBlockSchema,
  TrendChartBlockSchema,
  HoldingsTableBlockSchema,
  DefiRiskBlockSchema,
  WalletCompareBlockSchema,
  NarrativeBlockSchema,
]);
export type PageBlock = z.infer<typeof PageBlockSchema>;

export const PageSpecV1Schema = z
  .object({
    schemaVersion: z.literal(1),
    title: safeText('page titles', 80),
    subtitle: safeText('page subtitles', 180, 0)
      .transform((v) => (v.length ? v : undefined))
      .optional(),
    theme: PageThemeSchema.default({ palette: 'vivid', colorMode: 'auto' }),
    wallets: z.array(PageWalletSchema).min(1).max(MAX_PAGE_WALLETS),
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

    const blockIds = new Set<string>();
    let narrativeChars = 0;
    let trendCount = 0;

    for (const [i, b] of spec.blocks.entries()) {
      if (blockIds.has(b.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['blocks', i, 'id'],
          message: `Duplicate block id "${b.id}".`,
        });
      }
      blockIds.add(b.id);

      if ('walletId' in b && b.walletId !== 'all' && !walletIds.has(b.walletId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['blocks', i, 'walletId'],
          message: `Unknown walletId "${b.walletId}".`,
        });
      }
      if (b.type === 'wallet-compare') {
        if (!walletIds.has(b.firstWalletId) || !walletIds.has(b.secondWalletId)) {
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
      if (b.type === 'trend-chart') trendCount += 1;
      if (b.type === 'narrative') narrativeChars += b.markdown.length;
    }

    if (trendCount > MAX_TREND_BLOCKS) {
      ctx.addIssue({
        code: 'custom',
        path: ['blocks'],
        message: `At most ${MAX_TREND_BLOCKS} trend-chart blocks per page.`,
      });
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
