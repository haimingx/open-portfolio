import { z } from 'zod';
import { defineClientTool, type AgentTool } from '@/lib/agent-core';
import type { PortfolioPageContext } from '../../context';

const SectionSchema = z.enum(['chains', 'tokens', 'positions']);
const CardStyleSchema = z.enum(['vivid', 'soft', 'fade', 'blend']);
const WalletSegmentSchema = z
  .string()
  .trim()
  .regex(
    /^(0x[a-fA-F0-9]{40}|[a-zA-Z0-9-]{1,63}(\.[a-zA-Z0-9-]{1,63})*\.eth)$/,
    'Must be a valid EVM 0x address or .eth ENS name.',
  );

export const uiFilterChainTool = defineClientTool({
  name: 'ui_filter_chain',
  description:
    'Filters the currently inspected wallet page to a specific chain id, "other" for folded small chains, or null to show all chains. Contextual highlight ONLY for the currently inspected wallet page — never call when inspecting a different wallet.',
  inputSchema: z.object({
    chain: z.string().trim().min(1).max(32).nullable(),
  }),
  mode: 'fire-and-forget',
  summarizeForLlm: ({ chain }) =>
    chain ? `Filtered the page to chain "${chain}".` : 'Cleared chain filter to show all chains.',
});

export const uiSwitchModeTool = defineClientTool({
  name: 'ui_switch_mode',
  description:
    'Switches the wallet view between "portfolio" (holdings) and "story" (on-chain history strata). ONLY call when the user explicitly asks to switch view mode.',
  inputSchema: z.object({
    mode: z.enum(['portfolio', 'story']),
  }),
  mode: 'fire-and-forget',
  summarizeForLlm: ({ mode }) => `Switched view mode to "${mode}".`,
});

export const uiToggleSectionsTool = defineClientTool({
  name: 'ui_toggle_sections',
  description:
    'Hides or shows sections on the wallet page (chains, tokens, positions), always leaving at least one visible. ONLY call when the user explicitly asks to hide or show sections.',
  inputSchema: z.object({
    hide: z.array(SectionSchema).optional(),
    show: z.array(SectionSchema).optional(),
  }),
  mode: 'fire-and-forget',
  summarizeForLlm: ({ hide, show }) =>
    `Updated visible sections (hide: ${hide?.join(', ') || 'none'}; show: ${show?.join(', ') || 'none'}).`,
});

export const uiFocusItemTool = defineClientTool({
  name: 'ui_focus_item',
  description:
    'Expands, scrolls to, and highlights a specific token or DeFi position row on the currently inspected wallet page using its key ("<chain>:<tokenId>" or "<chain>:<poolId>"). Only use for items on the currently inspected wallet page.',
  inputSchema: z.object({
    kind: z.enum(['token', 'position']),
    key: z.string().trim().min(1).max(120),
  }),
  mode: 'fire-and-forget',
  summarizeForLlm: ({ kind, key }) => `Focused ${kind} "${key}" on the page.`,
});

export const uiNavigateTool = defineClientTool({
  name: 'ui_navigate',
  description:
    'Navigates the browser to another wallet page or a two-wallet VS comparison page. ONLY call when the user explicitly asks to open or navigate to another wallet or VS page — NEVER call for a side-question wallet lookup.',
  inputSchema: z.object({
    target: z.discriminatedUnion('type', [
      z.object({ type: z.literal('wallet'), wallet: WalletSegmentSchema }),
      z.object({
        type: z.literal('compare'),
        first: WalletSegmentSchema,
        second: WalletSegmentSchema,
      }),
    ]),
  }),
  mode: 'fire-and-forget',
  summarizeForLlm: ({ target }) =>
    target.type === 'wallet'
      ? `Navigated to wallet ${target.wallet}.`
      : `Navigated to comparison ${target.first} vs ${target.second}.`,
});

export const uiOpenShareTool = defineClientTool({
  name: 'ui_open_share',
  description:
    'Opens the Share Card dialog, optionally updating card palette style or story mode. ONLY call when the user explicitly asks to share or export a card.',
  inputSchema: z.object({
    card: CardStyleSchema.optional(),
    story: z.boolean().optional(),
  }),
  mode: 'fire-and-forget',
  summarizeForLlm: ({ card, story }) =>
    `Opened Share dialog${card ? ` with "${card}" style` : ''}${story !== undefined ? ` (story=${story})` : ''}.`,
});

export const uiOpenPageStudioTool = defineClientTool({
  name: 'ui_open_page_studio',
  description:
    'Opens or closes the inline Folio preview for a custom portfolio Folio. Automatically emitted by Folio builder tools; only invoke directly if the user explicitly asks to reopen or close a known pageId.',
  inputSchema: z.object({
    pageId: z.string().trim().min(1).max(128),
    action: z.enum(['open', 'close']).default('open'),
    slug: z.string().trim().min(1).max(64).optional(),
    revision: z.number().int().min(1).optional(),
  }),
  mode: 'fire-and-forget',
  summarizeForLlm: ({ pageId, action }) =>
    action === 'close'
      ? `Closed Folio preview for ${pageId}.`
      : `Opened Folio preview for ${pageId}.`,
});

export const portfolioClientTools: readonly AgentTool<PortfolioPageContext>[] = [
  uiFilterChainTool,
  uiSwitchModeTool,
  uiToggleSectionsTool,
  uiFocusItemTool,
  uiNavigateTool,
  uiOpenShareTool,
  uiOpenPageStudioTool,
];
