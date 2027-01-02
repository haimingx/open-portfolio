import type { ChatStatus } from 'ai';
import type { FormattedToolStep } from './tool-labels';

export type TimelineSegmentKind = 'reasoning' | 'commentary' | 'tools' | 'answer';

export type TurnStreamPhase = 'waiting' | 'working' | 'streaming-text' | 'idle';

export interface ChatEmptyLandingInput {
  isWorkspace: boolean;
  messageCount: number;
  isLoadingSession: boolean;
}

/**
 * Returns true only for a blank standalone /chat workspace that is not mid-fetch
 * into an existing conversation, keeping narrow drawers and /chat/[id] transitions
 * free of empty-hero flashes.
 */
export function isChatEmptyLanding({
  isWorkspace,
  messageCount,
  isLoadingSession,
}: ChatEmptyLandingInput): boolean {
  return isWorkspace && messageCount === 0 && !isLoadingSession;
}

export interface TurnStreamPhaseInput {
  status?: ChatStatus;
  isStreaming: boolean;
  lastSegmentKind: TimelineSegmentKind | null;
  hasActiveTool: boolean;
  hasAnswerText: boolean;
  isTrailingReasoningLive: boolean;
}

/**
 * Resolves the active assistant turn into one mutually exclusive streaming stage
 * so at most one live pulse indicator is visible at any moment:
 * - 'idle': turn is not actively generating
 * - 'working': live single Activity Trace header owns the 6px pulse dot
 * - 'streaming-text': trailing markdown prose owns the 7px inline trailing cursor
 * - 'waiting': submitted/empty/post-tool-pre-prose state owns the 10px waiting dot
 */
export function resolveTurnStreamPhase({
  status,
  isStreaming,
  lastSegmentKind,
  hasActiveTool,
  hasAnswerText,
  isTrailingReasoningLive,
}: TurnStreamPhaseInput): TurnStreamPhase {
  if (!isStreaming && status !== 'submitted') {
    return 'idle';
  }
  if (hasActiveTool || isTrailingReasoningLive) {
    return 'working';
  }
  if (lastSegmentKind === 'answer' && hasAnswerText) {
    return 'streaming-text';
  }
  return 'waiting';
}

const FENCE_LINE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const DSML_CALLS_BLOCK_RE =
  /<\s*[|\uFF5C]\s*DSML\s*[|\uFF5C]\s*(?:function_)?calls\b[^>]*>[\s\S]*?<\s*\/\s*[|\uFF5C]\s*DSML\s*[|\uFF5C]\s*(?:function_)?calls\s*>/gi;
const DSML_INVOKE_BLOCK_RE =
  /<\s*[|\uFF5C]\s*DSML\s*[|\uFF5C]\s*invoke\b[^>]*>[\s\S]*?<\s*\/\s*[|\uFF5C]\s*DSML\s*[|\uFF5C]\s*invoke\s*>/gi;
const DSML_PARAM_BLOCK_RE =
  /<\s*[|\uFF5C]\s*DSML\s*[|\uFF5C]\s*parameter\b[^>]*>[\s\S]*?<\s*\/\s*[|\uFF5C]\s*DSML\s*[|\uFF5C]\s*parameter\s*>/gi;
const DSML_ORPHAN_TAG_RE = /<\s*\/?\s*[|\uFF5C]\s*DSML\s*[|\uFF5C][^>]*>/gi;
const DSML_INCOMPLETE_TAIL_RE = /<\s*[|\uFF5C]\s*DSML\b[\s\S]*$/i;
const DSML_PARTIAL_PREFIX_TAIL_RE = /<\s*[|\uFF5C]\s*D(?:S(?:M(?:L)?)?)?\s*$/i;

function stripDsmlFromProse(raw: string): string {
  if (!raw.includes('<')) return raw;
  const cleaned = raw
    .replace(DSML_CALLS_BLOCK_RE, '')
    .replace(DSML_INVOKE_BLOCK_RE, '')
    .replace(DSML_PARAM_BLOCK_RE, '')
    .replace(DSML_ORPHAN_TAG_RE, '')
    .replace(DSML_INCOMPLETE_TAIL_RE, '')
    .replace(DSML_PARTIAL_PREFIX_TAIL_RE, '');
  return cleaned.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
}

/**
 * Defense-in-depth sanitizer removing leaked DeepSeek/model DSML tool-call markup
 * (complete ASCII/full-width blocks, orphaned tags, and incomplete streaming tails)
 * outside fenced code blocks while preserving normal prose verbatim.
 */
export function stripModelControlMarkup(text: string): string {
  if (!text || !text.includes('<')) return text;

  const normalized = text.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const parts: string[] = [];
  let proseLines: string[] = [];
  let activeFence: { char: string; len: number } | null = null;

  const flushProse = () => {
    if (proseLines.length === 0) return;
    parts.push(stripDsmlFromProse(proseLines.join('\n')));
    proseLines = [];
  };

  for (const line of lines) {
    if (activeFence) {
      parts.push(line);
      const closeRe = new RegExp(`^ {0,3}${activeFence.char}{${activeFence.len},}[ \\t]*$`);
      if (closeRe.test(line)) {
        activeFence = null;
      }
      continue;
    }

    const openMatch = FENCE_LINE_RE.exec(line);
    if (openMatch) {
      const marker = openMatch[1];
      const info = openMatch[2];
      const fenceChar = marker[0];
      if (fenceChar === '~' || !info.includes('`')) {
        flushProse();
        activeFence = { char: fenceChar, len: marker.length };
        parts.push(line);
        continue;
      }
    }

    proseLines.push(line);
  }

  flushProse();
  return parts.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export type TurnTimelineSegment =
  | { kind: 'reasoning'; id: string; text: string }
  | { kind: 'commentary'; id: string; text: string }
  | { kind: 'tools'; id: string; steps: FormattedToolStep[] }
  | { kind: 'answer'; id: string; text: string };

export type ActivityTraceEntry =
  | { kind: 'thought'; id: string; text: string }
  | { kind: 'commentary'; id: string; text: string }
  | { kind: 'tool'; id: string; step: FormattedToolStep; recovered?: boolean };

export interface ActivityTraceSummary {
  entries: ActivityTraceEntry[];
  isLive: boolean;
  hasActiveTool: boolean;
  isTrailingReasoningLive: boolean;
  headerLabel: string;
  warningBadge?: string;
  unrecoveredErrorCount: number;
  partialCount: number;
}

const FOLIO_TOOL_NAMES = new Set([
  'create_or_replace_portfolio_page',
  'patch_portfolio_page',
]);

/**
 * Consolidates all reasoning, commentary, and tool steps of an assistant turn into ONE
 * single in-place Activity Trace header + expandable chronological rail, suppressing
 * top-level retry warnings whenever a later call to the same tool succeeds.
 */
export function buildActivityTrace({
  segments,
  isMessageStreaming,
}: {
  segments: readonly TurnTimelineSegment[];
  isMessageStreaming: boolean;
}): ActivityTraceSummary | null {
  const preAnswerEntries: Array<
    | { kind: 'thought'; id: string; text: string }
    | { kind: 'commentary'; id: string; text: string }
    | { kind: 'tool'; id: string; step: FormattedToolStep }
  > = [];

  for (const seg of segments) {
    if (seg.kind === 'reasoning') {
      if (seg.text.trim()) {
        preAnswerEntries.push({ kind: 'thought', id: seg.id, text: seg.text });
      }
    } else if (seg.kind === 'commentary') {
      if (seg.text.trim()) {
        preAnswerEntries.push({ kind: 'commentary', id: seg.id, text: seg.text });
      }
    } else if (seg.kind === 'tools') {
      for (const step of seg.steps) {
        preAnswerEntries.push({ kind: 'tool', id: step.id, step });
      }
    }
  }

  if (preAnswerEntries.length === 0) return null;

  // Determine which errored tool calls were later recovered by a subsequent successful call to the same tool.
  const toolEntries = preAnswerEntries.filter(
    (e): e is { kind: 'tool'; id: string; step: FormattedToolStep } => e.kind === 'tool',
  );
  const recoveredToolIds = new Set<string>();
  for (let i = 0; i < toolEntries.length; i += 1) {
    const curr = toolEntries[i].step;
    if (curr.status !== 'error') continue;
    for (let j = i + 1; j < toolEntries.length; j += 1) {
      const later = toolEntries[j].step;
      if (
        later.toolName === curr.toolName &&
        (later.status === 'done' || later.status === 'partial')
      ) {
        recoveredToolIds.add(curr.id);
        break;
      }
    }
  }

  const entries: ActivityTraceEntry[] = preAnswerEntries.map((entry) =>
    entry.kind === 'tool' && recoveredToolIds.has(entry.step.id)
      ? { ...entry, recovered: true }
      : entry,
  );

  const allSteps = toolEntries.map((e) => e.step);
  const runningSteps = allSteps.filter((s) => s.status === 'running');
  const hasActiveTool = runningSteps.length > 0;
  const lastSegment = segments[segments.length - 1];
  const isTrailingReasoningLive =
    isMessageStreaming && !hasActiveTool && lastSegment?.kind === 'reasoning';
  const isLive = hasActiveTool || isTrailingReasoningLive;

  const unrecoveredErrorCount = allSteps.filter(
    (s) => s.status === 'error' && !recoveredToolIds.has(s.id),
  ).length;
  const partialCount = allSteps.filter((s) => s.status === 'partial').length;

  let headerLabel: string;
  if (hasActiveTool) {
    const current = runningSteps[runningSteps.length - 1];
    headerLabel = current.runningLabel;
  } else if (isTrailingReasoningLive) {
    headerLabel = 'Thinking\u2026';
  } else if (allSteps.length > 0) {
    const effectiveSteps = allSteps.filter((s) => !recoveredToolIds.has(s.id));
    const displaySteps = effectiveSteps.length > 0 ? effectiveSteps : allSteps;
    const dataSteps = displaySteps.filter((s) => s.kind === 'data');
    const actionSteps = displaySteps.filter((s) => s.kind === 'action');

    const dedupedDataLabels: string[] = [];
    const seenLabels = new Set<string>();
    for (const s of dataSteps) {
      if (!seenLabels.has(s.triggerDoneLabel)) {
        seenLabels.add(s.triggerDoneLabel);
        dedupedDataLabels.push(s.triggerDoneLabel);
      }
    }

    if (dedupedDataLabels.length === 1) {
      headerLabel = dedupedDataLabels[0];
    } else if (dedupedDataLabels.length === 2) {
      headerLabel = `${dedupedDataLabels[0]} · ${dedupedDataLabels[1]}`;
    } else if (dedupedDataLabels.length > 2) {
      const folioStep = [...dataSteps]
        .reverse()
        .find((s) => FOLIO_TOOL_NAMES.has(s.toolName));
      if (folioStep) {
        const otherDataCount = dataSteps.filter((s) => !FOLIO_TOOL_NAMES.has(s.toolName)).length;
        headerLabel =
          otherDataCount > 0
            ? `Checked ${otherDataCount} ${otherDataCount === 1 ? 'source' : 'sources'} · ${folioStep.triggerDoneLabel}`
            : folioStep.triggerDoneLabel;
      } else {
        headerLabel = `Checked ${dedupedDataLabels.length} sources`;
      }
    } else {
      headerLabel = actionSteps[actionSteps.length - 1]?.triggerDoneLabel ?? 'Updated view';
    }

    if (dataSteps.length > 0 && actionSteps.length > 0) {
      headerLabel = `${headerLabel} · Updated view`;
    }
  } else {
    headerLabel = 'Thought';
  }

  let warningBadge: string | undefined;
  if (!isLive) {
    if (unrecoveredErrorCount > 0) {
      warningBadge = `${unrecoveredErrorCount} ${unrecoveredErrorCount === 1 ? 'warning' : 'warnings'}`;
    } else if (partialCount > 0) {
      warningBadge = `${partialCount} partial`;
    }
  }

  return {
    entries,
    isLive,
    hasActiveTool,
    isTrailingReasoningLive,
    headerLabel,
    warningBadge,
    unrecoveredErrorCount,
    partialCount,
  };
}

export type ChatLandingLane = 'wallet' | 'compare' | 'folio' | 'market';

export interface ChatLandingStarter {
  icon: ChatLandingLane;
  label: string;
  prompt: string;
}

export const CHAT_LANDING_HEADLINES = [
  'Where should we start?',
  'What would you like to inspect?',
  'Which wallet or market is next?',
  'What are we tracking today?',
  'Ready to build a live Folio?',
  'Which portfolio should we open?',
] as const;

const CHAT_LANDING_STARTER_LANES: readonly (readonly ChatLandingStarter[])[] = [
  [
    {
      icon: 'wallet',
      label: 'Analyze vitalik.eth holdings and risk',
      prompt: 'Give me a portfolio overview and DeFi risk check for vitalik.eth.',
    },
    {
      icon: 'wallet',
      label: 'Inspect hayden.eth across chains',
      prompt: 'Inspect hayden.eth holdings, chain distribution, and recent transfers.',
    },
    {
      icon: 'wallet',
      label: 'Review stani.eth DeFi positions',
      prompt: 'Give me a portfolio overview and DeFi lending exposure breakdown for stani.eth.',
    },
    {
      icon: 'wallet',
      label: 'Audit griff.eth asset and chain mix',
      prompt: 'Analyze griff.eth asset allocation, top tokens, and 7-day trend.',
    },
  ],
  [
    {
      icon: 'compare',
      label: 'Compare vitalik.eth and griff.eth',
      prompt: 'Compare vitalik.eth and griff.eth on net worth, chain mix, and on-chain age.',
    },
    {
      icon: 'compare',
      label: 'Compare vitalik.eth and hayden.eth',
      prompt: 'Compare vitalik.eth and hayden.eth across net worth, chain concentration, and DeFi exposure.',
    },
    {
      icon: 'compare',
      label: 'Compare stani.eth and hayden.eth',
      prompt: 'Compare stani.eth and hayden.eth on token holdings, lending positions, and chain footprint.',
    },
    {
      icon: 'compare',
      label: 'Compare griff.eth and stani.eth',
      prompt: 'Compare griff.eth and stani.eth on net worth, L2 activity, and asset mix.',
    },
  ],
  [
    {
      icon: 'folio',
      label: 'Build a live ETH market Folio',
      prompt:
        'Build a live pure-market Folio for ETH with a token chart and ETH, BTC, SOL, and AAVE benchmarks.',
    },
    {
      icon: 'folio',
      label: 'Build a reusable DeFi risk template',
      prompt:
        'Build a privacy-first reusable DeFi risk template Folio with no hardcoded wallet, featuring Aave and Morpho guardrails and holdings.',
    },
    {
      icon: 'folio',
      label: 'Build a live vitalik.eth treasury Folio',
      prompt:
        'Build a live custom Folio for vitalik.eth with chain allocation, key metrics, and top holdings.',
    },
    {
      icon: 'folio',
      label: 'Build a comparison Folio for two wallets',
      prompt:
        'Build a live comparison Folio for vitalik.eth and hayden.eth with side-by-side metrics and chain allocation.',
    },
  ],
  [
    {
      icon: 'market',
      label: 'Check ETH price and 7-day range',
      prompt: 'Check the live ETH market price, 24h change, and 7-day high/low range.',
    },
    {
      icon: 'market',
      label: 'Check BTC and SOL 7-day momentum',
      prompt: 'Compare live BTC and SOL spot prices, 24h changes, and 7-day ranges.',
    },
    {
      icon: 'market',
      label: 'Check AAVE live quote and trend',
      prompt: 'Check the live AAVE token price, 24h change, and 7-day trajectory.',
    },
    {
      icon: 'market',
      label: 'Compare ETH, BTC, SOL, and AAVE',
      prompt: 'Check live market prices and 24h performance for ETH, BTC, SOL, and AAVE.',
    },
  ],
];

function mixSeed(seed: number, salt: number): number {
  let x = (Math.trunc(seed) ^ salt) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

/**
 * Deterministically picks one curated editorial headline and one starter from each of the 4
 * capability lanes (`wallet`, `compare`, `folio`, `market`) for SSR-safe `/chat` landing hydration.
 */
export function pickChatLandingContent(seed: number): {
  headline: string;
  starters: ChatLandingStarter[];
} {
  const safeSeed = Number.isFinite(seed) ? Math.abs(Math.trunc(seed)) : 0;
  const headline = CHAT_LANDING_HEADLINES[safeSeed % CHAT_LANDING_HEADLINES.length];
  const starters = CHAT_LANDING_STARTER_LANES.map((lane, laneIdx) => {
    const idx = mixSeed(safeSeed, (laneIdx + 1) * 0x9e3779b1) % lane.length;
    return lane[idx];
  });
  return { headline, starters };
}

/** Returns a fresh seed guaranteed to select a different landing headline than `previousSeed`. */
export function nextChatLandingSeed(previousSeed: number): number {
  const prevIdx =
    (Number.isFinite(previousSeed) ? Math.abs(Math.trunc(previousSeed)) : 0) %
    CHAT_LANDING_HEADLINES.length;
  const base = Math.floor(Math.random() * 1_000_000);
  return base % CHAT_LANDING_HEADLINES.length === prevIdx ? base + 1 : base;
}
