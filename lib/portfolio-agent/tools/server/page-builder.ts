import 'server-only';

import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { defineServerTool, type Actor, type ToolContext } from '@/lib/agent-core';
import { checkPageMutationRateLimit } from '@/lib/agent-rate-limit';
import { shortAddress } from '@/lib/format';
import { resolveRawPatchOps, resolveWalletInputs } from '@/lib/portfolio-pages/api-helpers';
import {
  MAX_PAGE_BLOCKS,
  MAX_PAGE_WALLETS,
  PAGE_COLOR_MODES,
  PAGE_PALETTES,
} from '@/lib/portfolio-pages/constants';
import { isWalletBlockType } from '@/lib/portfolio-pages/entities';
import {
  normalizeCreatePageInput,
  normalizePatchOps,
  normalizeRawPageBlock,
  sanitizeToolEntityId,
} from '@/lib/portfolio-pages/normalize';
import { invalidatePortfolioPageCache } from '@/lib/portfolio-pages/public-loader';
import {
  applyPagePatchOps,
  buildToolPageBlockInputSchema,
  FORBIDDEN_HTML_RE,
  PageHeroSchema,
  PageSpecV1Schema,
  safeSpecText,
  type PageBlock,
  type PageSpecV1,
  type PageWallet,
} from '@/lib/portfolio-pages/spec';
import {
  getPortfolioPageStore,
  PortfolioPageLimitError,
  type PortfolioPageRecord,
} from '@/lib/portfolio-pages/store';
import { isAddressLikeLabel } from '@/lib/portfolio-pages/wallet-identity';
import {
  buildPageFromTemplate,
  PAGE_TEMPLATE_IDS,
  type PageTemplateId,
} from '@/lib/portfolio-pages/templates';
import { resolveWalletRoute } from '@/lib/wallet-route';
import type { PortfolioPageContext, WalletRef } from '../../context';

const MAX_TOOL_PATCH_OPS = 6;
const safeToolText = safeSpecText;
const OptionalLooseIdSchema = z.string().trim().min(1).max(48).optional();
const ToolPageBlockInputSchema = buildToolPageBlockInputSchema();

const ToolThemePatchSchema = z.union([
  z.enum(PAGE_PALETTES),
  z.object({
    palette: z.enum(PAGE_PALETTES).optional(),
    colorMode: z.enum(PAGE_COLOR_MODES).optional(),
  }),
]);

const ToolWalletInputSchema = z.union([
  z.string().trim().min(1).max(100),
  z.object({
    id: OptionalLooseIdSchema,
    wallet: z.string().trim().min(1).max(100).optional(),
    address: z.string().trim().min(1).max(100).optional(),
    label: safeToolText('wallet labels', 40).optional(),
  }),
]);

const createOrReplaceInputSchema = z.object({
  pageId: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .optional()
    .describe('Existing draft ID to replace; omit to create a new draft.'),
  replaceActive: z
    .boolean()
    .optional()
    .describe('When true and pageId is omitted, replaces the currently open activePageDraft.'),
  templateId: z
    .enum(PAGE_TEMPLATE_IDS)
    .optional()
    .describe(
      'Starter template: executive-overview, defi-risk-audit, multi-wallet-treasury, or head-to-head-brief.',
    ),
  title: safeToolText('page titles', 80)
    .optional()
    .describe(
      'Evergreen Folio title — never include calendar dates, "snapshot" / "as of …", duplicate chain counts, or volatile spot USD totals/percentages.',
    ),
  subtitle: safeToolText('page subtitles', 180, 0)
    .optional()
    .describe(
      'Optional concise evergreen subtitle framing the Folio purpose or monitoring lens (omit when title is self-explanatory). Never include dates, "snapshot" / "as of …", duplicate chain counts, or spot USD totals/percentages.',
    ),
  theme: ToolThemePatchSchema.optional(),
  palette: z.enum(PAGE_PALETTES).optional(),
  colorMode: z.enum(PAGE_COLOR_MODES).optional(),
  hero: PageHeroSchema.partial().optional(),
  wallets: z
    .array(ToolWalletInputSchema)
    .min(0)
    .max(MAX_PAGE_WALLETS)
    .optional()
    .describe(
      '0 to 3 EVM addresses or ENS names. Pass [] for a pure Market/Token Folio (token-chart + market-benchmark + narrative) or a Privacy-First Reusable Template (wallet blocks with no hardcoded address). When omitted on a wallet/compare page, defaults to the inspected page wallet(s).',
    ),
  blocks: z.array(ToolPageBlockInputSchema).min(1).max(MAX_PAGE_BLOCKS).optional(),
  narrativeMarkdown: safeToolText('narrative blocks', 2400)
    .optional()
    .describe(
      'Optional evergreen commentary (role, strategy lens, or monitoring cues — never freeze volatile spot USD figures or percentages).',
    ),
});

const ToolPatchOpSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('set_meta'),
    title: safeToolText('page titles', 80).optional(),
    subtitle: safeToolText('page subtitles', 180, 0).nullable().optional(),
    theme: ToolThemePatchSchema.optional(),
    palette: z.enum(PAGE_PALETTES).optional(),
    colorMode: z.enum(PAGE_COLOR_MODES).optional(),
    hero: PageHeroSchema.partial().optional(),
  }),
  z
    .object({
      op: z.literal('upsert_wallet'),
      id: z.string().trim().min(1).max(32),
      wallet: z.string().trim().min(1).max(100).optional(),
      address: z.string().trim().min(1).max(100).optional(),
      label: safeToolText('wallet labels', 40).nullable().optional(),
    })
    .refine((op) => Boolean(op.wallet || op.address), {
      message: 'upsert_wallet requires wallet or address.',
    }),
  z.object({
    op: z.literal('remove_wallet'),
    walletId: z.string().trim().min(1).max(32),
  }),
  z.object({
    op: z.literal('upsert_block'),
    block: ToolPageBlockInputSchema,
    index: z.number().int().min(0).max(MAX_PAGE_BLOCKS).optional(),
  }),
  z.object({
    op: z.literal('remove_block'),
    blockId: z.string().trim().min(1).max(32),
  }),
  z.object({
    op: z.literal('reorder_blocks'),
    blockIds: z.array(z.string().trim().min(1).max(32)).min(1).max(MAX_PAGE_BLOCKS),
  }),
]);

const patchPageInputSchema = z.object({
  pageId: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .optional()
    .describe('Target draft pageId; defaults to the currently open activePageDraft.'),
  ops: z
    .union([z.array(ToolPatchOpSchema).min(1).max(MAX_TOOL_PATCH_OPS), z.string().min(2)])
    .describe('1 to 6 ordered atomic patch operations.'),
});

function resolveOwnerAnonId(actor: Actor): string | null {
  return actor.anonId?.trim() || null;
}

function formatZodIssues(issues: readonly z.core.$ZodIssue[]): string[] {
  return issues.slice(0, 4).map((issue) => {
    const path = issue.path.length ? `${issue.path.join('.')}: ` : '';
    return `${path}${issue.message}`;
  });
}

function pickDistinctLabel(
  rawLabel: string | undefined,
  address: string,
  ensName: string | null,
): string | undefined {
  const clean = rawLabel?.trim();
  if (!clean) return undefined;
  if (ensName && clean.toLowerCase() === ensName.toLowerCase()) return undefined;
  if (isAddressLikeLabel(clean, address)) return undefined;
  if (FORBIDDEN_HTML_RE.test(clean)) return undefined;
  return clean.slice(0, 40);
}

async function resolveWalletsFromContext(
  pageContext?: PortfolioPageContext,
): Promise<{ ok: true; wallets: PageWallet[] } | { ok: false; error: string }> {
  const refs: WalletRef[] = [];
  if (pageContext?.wallet) refs.push(pageContext.wallet);
  if (pageContext?.compareWallet) refs.push(pageContext.compareWallet);

  if (refs.length === 0) {
    return { ok: true, wallets: [] };
  }

  const wallets: PageWallet[] = [];
  const seen = new Set<string>();

  for (const ref of refs) {
    const target = ref.address.trim();
    const route = await resolveWalletRoute(target);
    if (!route) {
      return { ok: false, error: `Could not resolve wallet "${target}".` };
    }
    const lower = route.address.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);

    const ensName = route.name ?? ref.ensName ?? null;
    const label = pickDistinctLabel(ref.label, lower, ensName);
    wallets.push({
      id: `w${wallets.length + 1}`,
      address: lower,
      ...(ensName ? { ensName } : {}),
      ...(label ? { label } : {}),
    });
  }

  return { ok: true, wallets };
}

function defaultTitleForFolio(wallets: readonly PageWallet[], blocks?: readonly unknown[]): string {
  if (wallets.length === 0) {
    const tokenBlock = blocks?.find(
      (b): b is { type: 'token-chart'; symbol?: string } =>
        typeof b === 'object' && b !== null && (b as { type?: unknown }).type === 'token-chart',
    );
    if (tokenBlock?.symbol) {
      return `${tokenBlock.symbol} Market Monitor`.slice(0, 80);
    }
    const hasWallet = blocks?.some((b) => {
      const t =
        typeof b === 'object' && b !== null ? ((b as { type?: unknown }).type as PageBlock['type']) : null;
      return Boolean(t && isWalletBlockType(t));
    });
    return hasWallet ? 'Portfolio Template' : 'Market Monitor';
  }
  const first = wallets[0];
  const firstLabel = first.label || first.ensName || shortAddress(first.address);
  if (wallets.length === 1) return 'Portfolio Brief';
  if (wallets.length === 2) {
    const second = wallets[1];
    const secondLabel = second.label || second.ensName || shortAddress(second.address);
    return `${firstLabel} & ${secondLabel} Brief`.slice(0, 80);
  }
  return `Combined Portfolio (${wallets.length} Wallets)`.slice(0, 80);
}

function buildPageLlmView(record: PortfolioPageRecord) {
  return {
    pageId: record.id,
    slug: record.slug,
    revision: record.revision,
    visibility: record.visibility,
    title: record.spec.title,
    theme: record.spec.theme,
    wallets: record.spec.wallets.map((w) => ({
      id: w.id,
      address: w.address,
      ...(w.ensName ? { ensName: w.ensName } : {}),
      ...(w.label ? { label: w.label } : {}),
    })),
    blockOutline: record.spec.blocks.map((b) => ({
      id: b.id,
      type: b.type,
      ...(b.title ? { title: b.title } : {}),
      ...('walletId' in b ? { walletId: b.walletId } : {}),
    })),
  };
}

function buildPageDraftUiCard(record: PortfolioPageRecord) {
  return {
    type: 'page-draft',
    title: record.spec.title,
    payload: {
      pageId: record.id,
      slug: record.slug,
      revision: record.revision,
      visibility: record.visibility,
      title: record.spec.title,
      palette: record.spec.theme.palette,
      walletCount: record.spec.wallets.length,
      wallets: record.spec.wallets.map((w) => ({
        id: w.id,
        label: w.label ?? w.ensName ?? undefined,
        address: w.address,
      })),
      blocks: record.spec.blocks.map((b) => ({
        id: b.id,
        type: b.type,
        ...(b.title ? { title: b.title } : {}),
      })),
    },
  };
}

function emitOpenStudioAction(
  ctx: ToolContext<PortfolioPageContext>,
  record: PortfolioPageRecord,
): void {
  const actionId = randomUUID();
  ctx.emitData({
    type: 'data-ui-action',
    id: actionId,
    data: {
      actionId,
      name: 'ui_open_page_studio',
      args: {
        pageId: record.id,
        action: 'open',
        slug: record.slug,
        revision: record.revision,
      },
    },
  });
}

function chooseDefaultTemplate(
  wallets: readonly PageWallet[],
  pageContext?: PortfolioPageContext,
): PageTemplateId {
  if (wallets.length >= 2 && pageContext?.pageType === 'compare') {
    return 'head-to-head-brief';
  }
  if (wallets.length >= 2) {
    return 'multi-wallet-treasury';
  }
  return 'executive-overview';
}

export const createOrReplacePortfolioPageTool = defineServerTool<
  z.infer<typeof createOrReplaceInputSchema>,
  unknown,
  PortfolioPageContext
>({
  name: 'create_or_replace_portfolio_page',
  description:
    'Creates a new live custom Folio (or replaces an existing draft) supporting 3 modes: (A) Pure Market/Token Folio with wallets:[] + token-chart/market-benchmark/narrative; (B) Wallet/Compare Folio with 1-3 wallets; (C) Privacy-First Reusable Template with wallets:[] + wallet blocks (readers enter any address live via ?address=). Supports up to 10 composable live blocks (chain-strata, kpi-strip with optional scoped metrics & protocols[], allocation-breakdown with protocols[], watchlist-rules with protocols[], activity-feed, market-benchmark, token-chart, trend-chart, holdings-table with protocol/protocols[]/category/sort filters, defi-risk, wallet-compare, narrative; span:"half" pairs 2 consecutive blocks side-by-side). Block and rule IDs are auto-generated if omitted. Keep title, optional subtitle, and narrative evergreen (never include dates, "snapshot"/"as of", duplicate chain counts, or volatile spot numbers).',
  inputSchema: createOrReplaceInputSchema,
  execute: async (rawInput, ctx) => {
    const ownerAnonId = resolveOwnerAnonId(ctx.actor);
    if (!ownerAnonId) {
      return {
        llmView: {
          error: 'Custom portfolio pages require an active anonymous session cookie.',
        },
      };
    }

    const rateLimit = await checkPageMutationRateLimit({
      ip: `tool:${ownerAnonId}`,
      actorKey: `a:${ownerAnonId}`,
    });
    if (!rateLimit.allowed) {
      return {
        llmView: {
          error: `Too many page edits in a short time. Try again in ${rateLimit.retryAfterSec}s.`,
        },
      };
    }

    const input = normalizeCreatePageInput(rawInput as Record<string, unknown>);
    const normalizedInputBlocks = input.blocks;
    const isPureMarketCandidate =
      Boolean(normalizedInputBlocks?.length) &&
      !normalizedInputBlocks!.some((b) => {
        const t =
          typeof b === 'object' && b !== null
            ? ((b as { type?: unknown }).type as PageBlock['type'])
            : null;
        return Boolean(t && isWalletBlockType(t));
      });

    const walletResult =
      input.wallets !== undefined
        ? await resolveWalletInputs(input.wallets, {
            sanitizeId: sanitizeToolEntityId,
            sanitizeLabel: pickDistinctLabel,
          })
        : isPureMarketCandidate
          ? ({ ok: true, wallets: [] } as const)
          : await resolveWalletsFromContext(ctx.pageContext);

    if (!walletResult.ok) {
      return { llmView: { error: walletResult.error } };
    }
    const wallets = walletResult.wallets;

    let candidateSpec: unknown;
    try {
      if (input.templateId || !normalizedInputBlocks?.length) {
        const templateId =
          (input.templateId as PageTemplateId | undefined) ??
          chooseDefaultTemplate(wallets, ctx.pageContext);
        const base = buildPageFromTemplate({
          templateId,
          wallets,
          title: input.title,
          subtitle: input.subtitle,
          narrativeMarkdown: input.narrativeMarkdown,
          theme: input.theme as Partial<PageSpecV1['theme']> | undefined,
        });
        candidateSpec = {
          ...base,
          ...(input.hero ? { hero: { ...base.hero, ...input.hero } } : {}),
          ...(normalizedInputBlocks?.length ? { blocks: normalizedInputBlocks } : {}),
        };
      } else {
        const blocks: unknown[] = [...normalizedInputBlocks];
        const hasNarrative = blocks.some(
          (b) => typeof b === 'object' && b !== null && (b as { type?: unknown }).type === 'narrative',
        );
        if (input.narrativeMarkdown && !hasNarrative && blocks.length < MAX_PAGE_BLOCKS) {
          const usedIds = new Set(
            blocks
              .map((b) => (typeof b === 'object' && b !== null ? (b as { id?: unknown }).id : null))
              .filter((id): id is string => typeof id === 'string'),
          );
          blocks.push(
            normalizeRawPageBlock(
              {
                id: 'notes',
                type: 'narrative',
                title: 'Notes',
                tone: 'editorial',
                markdown: input.narrativeMarkdown,
              },
              usedIds,
            ),
          );
        }
        const hasCompareBlock = blocks.some(
          (b) =>
            typeof b === 'object' &&
            b !== null &&
            (b as { type?: unknown }).type === 'wallet-compare',
        );
        const defaultShowCurve = wallets.length > 0;
        candidateSpec = {
          schemaVersion: 1,
          title: input.title ?? defaultTitleForFolio(wallets, blocks),
          ...(input.subtitle ? { subtitle: input.subtitle } : {}),
          theme: {
            palette: input.theme?.palette ?? 'vivid',
            colorMode: input.theme?.colorMode ?? 'auto',
          },
          wallets,
          hero: {
            mode:
              (input.hero?.mode as string | undefined) ??
              (hasCompareBlock ? 'compare' : 'value'),
            scope:
              (input.hero?.scope as string | undefined) ??
              (wallets.length > 1 ? 'combined' : 'primary'),
            showCurve:
              typeof input.hero?.showCurve === 'boolean'
                ? input.hero.showCurve
                : defaultShowCurve,
          },
          blocks,
        };
      }
    } catch (error) {
      return {
        llmView: {
          error: error instanceof Error ? error.message : 'Unable to construct portfolio page.',
        },
      };
    }

    const parsedSpec = PageSpecV1Schema.safeParse(candidateSpec);
    if (!parsedSpec.success) {
      const issues = formatZodIssues(parsedSpec.error.issues);
      return {
        llmView: {
          error: `Invalid Folio spec: ${issues.join('; ')}`,
          validationErrors: issues,
        },
      };
    }
    const spec: PageSpecV1 = parsedSpec.data;

    const store = getPortfolioPageStore();
    const explicitPageId = input.pageId?.trim() || undefined;
    const activePageId = input.replaceActive
      ? ctx.pageContext?.activePageDraft?.pageId?.trim() || undefined
      : undefined;
    const targetPageId = explicitPageId ?? activePageId;

    let record: PortfolioPageRecord | null = null;
    try {
      if (targetPageId) {
        record = await store.updatePageSpec(targetPageId, ownerAnonId, spec);
        if (!record) {
          if (explicitPageId) {
            return {
              llmView: {
                error: 'Page draft not found or not owned by this session.',
              },
            };
          }
          // Active draft expired or was deleted; create a fresh draft seamlessly.
          record = await store.createPage({
            ownerAnonId,
            spec,
            sourceSessionId: ctx.sessionId,
          });
        }
      } else {
        record = await store.createPage({
          ownerAnonId,
          spec,
          sourceSessionId: ctx.sessionId,
        });
      }
    } catch (error) {
      if (error instanceof PortfolioPageLimitError) {
        return { llmView: { error: error.message } };
      }
      return {
        llmView: {
          error: 'Unable to save portfolio page draft right now.',
        },
      };
    }

    if (record.visibility !== 'draft') {
      invalidatePortfolioPageCache(record.slug);
    }

    emitOpenStudioAction(ctx, record);

    return {
      llmView: buildPageLlmView(record),
      uiCard: buildPageDraftUiCard(record),
    };
  },
});

export const patchPortfolioPageTool = defineServerTool<
  z.infer<typeof patchPageInputSchema>,
  unknown,
  PortfolioPageContext
>({
  name: 'patch_portfolio_page',
  description:
    'Applies 1 to 6 atomic patch operations (set_meta, upsert_wallet, remove_wallet, upsert_block, remove_block, reorder_blocks) to an existing custom Folio owned by the current anonymous session, validates the result, increments revision, and refreshes the preview. Keep title, subtitle, and narrative evergreen without dates, "snapshot" wording, or hardcoded volatile spot figures.',
  inputSchema: patchPageInputSchema,
  execute: async (input, ctx) => {
    const ownerAnonId = resolveOwnerAnonId(ctx.actor);
    if (!ownerAnonId) {
      return {
        llmView: {
          error: 'Custom portfolio pages require an active anonymous session cookie.',
        },
      };
    }

    const targetPageId =
      input.pageId?.trim() || ctx.pageContext?.activePageDraft?.pageId?.trim() || '';
    if (!targetPageId) {
      return {
        llmView: {
          error:
            'No active portfolio page draft found. Call create_or_replace_portfolio_page first or provide pageId.',
        },
      };
    }

    const rateLimit = await checkPageMutationRateLimit({
      ip: `tool:${ownerAnonId}`,
      actorKey: `a:${ownerAnonId}`,
    });
    if (!rateLimit.allowed) {
      return {
        llmView: {
          error: `Too many page edits in a short time. Try again in ${rateLimit.retryAfterSec}s.`,
        },
      };
    }

    const store = getPortfolioPageStore();
    let existing: PortfolioPageRecord | null;
    try {
      existing = await store.getPageByIdForOwner(targetPageId, ownerAnonId);
    } catch {
      return { llmView: { error: 'Unable to load portfolio page draft right now.' } };
    }
    if (!existing) {
      return {
        llmView: {
          error: 'Page draft not found or not owned by this session.',
        },
      };
    }

    const normalizedOps = normalizePatchOps(
      input.ops,
      existing.spec.blocks.map((b) => b.id),
    );
    if (normalizedOps.length === 0 || normalizedOps.length > MAX_TOOL_PATCH_OPS) {
      return {
        llmView: {
          error: `Provide 1 to ${MAX_TOOL_PATCH_OPS} valid patch operations.`,
        },
      };
    }

    const resolvedOps = await resolveRawPatchOps(
      normalizedOps as unknown as Parameters<typeof resolveRawPatchOps>[0],
    );
    if (!resolvedOps.ok) {
      return {
        llmView: {
          error: `Invalid patch operations; draft was not modified: ${resolvedOps.errors.slice(0, 3).join('; ')}`,
          validationErrors: resolvedOps.errors,
        },
      };
    }

    const patched = applyPagePatchOps(existing.spec, resolvedOps.ops);
    if (!patched.ok) {
      return {
        llmView: {
          error: `Patch validation failed; draft was not modified: ${patched.errors.slice(0, 3).join('; ')}`,
          validationErrors: patched.errors,
        },
      };
    }

    let updated: PortfolioPageRecord | null;
    try {
      updated = await store.updatePageSpec(targetPageId, ownerAnonId, patched.spec);
    } catch {
      return { llmView: { error: 'Unable to save updated portfolio page draft right now.' } };
    }
    if (!updated) {
      return {
        llmView: {
          error: 'Page draft not found or not owned by this session.',
        },
      };
    }

    if (updated.visibility !== 'draft') {
      invalidatePortfolioPageCache(updated.slug);
    }

    emitOpenStudioAction(ctx, updated);

    return {
      llmView: buildPageLlmView(updated),
      uiCard: buildPageDraftUiCard(updated),
    };
  },
});
