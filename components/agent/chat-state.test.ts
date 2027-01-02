import { describe, expect, it } from 'vitest';
import {
  buildActivityTrace,
  CHAT_LANDING_HEADLINES,
  isChatEmptyLanding,
  nextChatLandingSeed,
  pickChatLandingContent,
  resolveTurnStreamPhase,
  stripModelControlMarkup,
  type TurnTimelineSegment,
} from './chat-state';
import { formatToolStep } from './tool-labels';

describe('isChatEmptyLanding', () => {
  it('returns true only for standalone /chat workspace with 0 messages and not loading a session', () => {
    expect(
      isChatEmptyLanding({ isWorkspace: true, messageCount: 0, isLoadingSession: false }),
    ).toBe(true);
  });

  it('returns false for docked side drawers even with 0 messages', () => {
    expect(
      isChatEmptyLanding({ isWorkspace: false, messageCount: 0, isLoadingSession: false }),
    ).toBe(false);
  });

  it('returns false while switching or hydrating an existing /chat/[id] session', () => {
    expect(
      isChatEmptyLanding({ isWorkspace: true, messageCount: 0, isLoadingSession: true }),
    ).toBe(false);
  });

  it('returns false once the conversation has at least one message', () => {
    expect(
      isChatEmptyLanding({ isWorkspace: true, messageCount: 1, isLoadingSession: false }),
    ).toBe(false);
    expect(
      isChatEmptyLanding({ isWorkspace: true, messageCount: 4, isLoadingSession: false }),
    ).toBe(false);
  });
});

describe('resolveTurnStreamPhase', () => {
  it('returns idle whenever the turn is neither streaming nor submitted', () => {
    expect(
      resolveTurnStreamPhase({
        status: 'ready',
        isStreaming: false,
        lastSegmentKind: 'answer',
        hasActiveTool: false,
        hasAnswerText: true,
        isTrailingReasoningLive: false,
      }),
    ).toBe('idle');

    expect(
      resolveTurnStreamPhase({
        status: 'error',
        isStreaming: false,
        lastSegmentKind: null,
        hasActiveTool: false,
        hasAnswerText: false,
        isTrailingReasoningLive: false,
      }),
    ).toBe('idle');
  });

  it('returns waiting immediately on submit or empty streaming turn before any part arrives', () => {
    expect(
      resolveTurnStreamPhase({
        status: 'submitted',
        isStreaming: false,
        lastSegmentKind: null,
        hasActiveTool: false,
        hasAnswerText: false,
        isTrailingReasoningLive: false,
      }),
    ).toBe('waiting');

    expect(
      resolveTurnStreamPhase({
        status: 'streaming',
        isStreaming: true,
        lastSegmentKind: null,
        hasActiveTool: false,
        hasAnswerText: false,
        isTrailingReasoningLive: false,
      }),
    ).toBe('waiting');
  });

  it('returns waiting after completed tools/cards before prose streaming begins', () => {
    expect(
      resolveTurnStreamPhase({
        status: 'streaming',
        isStreaming: true,
        lastSegmentKind: 'tools',
        hasActiveTool: false,
        hasAnswerText: false,
        isTrailingReasoningLive: false,
      }),
    ).toBe('waiting');
  });

  it('returns working while reasoning is live or a tool call is actively running', () => {
    expect(
      resolveTurnStreamPhase({
        status: 'streaming',
        isStreaming: true,
        lastSegmentKind: 'reasoning',
        hasActiveTool: false,
        hasAnswerText: false,
        isTrailingReasoningLive: true,
      }),
    ).toBe('working');

    expect(
      resolveTurnStreamPhase({
        status: 'streaming',
        isStreaming: true,
        lastSegmentKind: 'tools',
        hasActiveTool: true,
        hasAnswerText: false,
        isTrailingReasoningLive: false,
      }),
    ).toBe('working');
  });

  it('returns streaming-text strictly when active prose is the trailing segment and no tool/reasoning is live', () => {
    expect(
      resolveTurnStreamPhase({
        status: 'streaming',
        isStreaming: true,
        lastSegmentKind: 'answer',
        hasActiveTool: false,
        hasAnswerText: true,
        isTrailingReasoningLive: false,
      }),
    ).toBe('streaming-text');
  });

  it('enforces strict mutual exclusion if a tool or reasoning becomes active', () => {
    expect(
      resolveTurnStreamPhase({
        status: 'streaming',
        isStreaming: true,
        lastSegmentKind: 'answer',
        hasActiveTool: true,
        hasAnswerText: true,
        isTrailingReasoningLive: false,
      }),
    ).toBe('working');
  });
});

describe('stripModelControlMarkup (DeepSeek DSML sanitizer)', () => {
  it('strips complete ASCII and full-width DSML function_calls blocks while keeping surrounding prose intact', () => {
    const ascii =
      'Here is your Folio.< | DSML | calls>< | DSML | invoke name="patch_portfolio_page">< | DSML | parameter name="ops">[]</ | DSML | parameter></ | DSML | invoke></ | DSML | calls> Ready to preview.';
    expect(stripModelControlMarkup(ascii)).toBe('Here is your Folio. Ready to preview.');

    const fullWidth =
      'Updated the layout.\n<｜DSML｜function_calls><｜DSML｜invoke name="create_or_replace_portfolio_page"><｜DSML｜parameter name="title">ETH</｜DSML｜parameter></｜DSML｜invoke></｜DSML｜function_calls>';
    expect(stripModelControlMarkup(fullWidth)).toBe('Updated the layout.');
  });

  it('strips orphaned tags and incomplete streaming DSML tail fragments without touching fenced code blocks', () => {
    expect(
      stripModelControlMarkup(
        'Building now... < | DSML | function_calls>< | DSML | invoke name="patch',
      ),
    ).toBe('Building now...');
    expect(stripModelControlMarkup('Wait < | DS')).toBe('Wait');
    expect(stripModelControlMarkup('< | DSML | invoke name="x"></ | DSML | invoke>')).toBe('');

    const fenced = 'Example:\n```xml\n< | DSML | calls></ | DSML | calls>\n```\nDone.';
    expect(stripModelControlMarkup(fenced)).toBe(fenced);
  });
});

describe('buildActivityTrace (single in-place trace + smart retry warning hygiene)', () => {
  it('consolidates multi-step reasoning + retries into ONE trace and suppresses top-level warning when a later retry succeeds', () => {
    const failedAttempt1 = formatToolStep({
      id: 'tc-1',
      name: 'patch_portfolio_page',
      state: 'output-available',
      output: { error: 'Invalid ops' },
    });
    const failedAttempt2 = formatToolStep({
      id: 'tc-2',
      name: 'patch_portfolio_page',
      state: 'output-available',
      output: { error: 'Invalid palette' },
    });
    const succeededAttempt3 = formatToolStep({
      id: 'tc-3',
      name: 'patch_portfolio_page',
      state: 'output-available',
      output: { title: 'ETH Desk', revision: 2 },
    });

    const segments: TurnTimelineSegment[] = [
      { kind: 'reasoning', id: 'r1', text: 'Attempt 1' },
      { kind: 'tools', id: 't1', steps: [failedAttempt1] },
      { kind: 'reasoning', id: 'r2', text: 'Fixing patch ops' },
      { kind: 'tools', id: 't2', steps: [failedAttempt2] },
      { kind: 'reasoning', id: 'r3', text: 'Finalizing valid patch' },
      { kind: 'tools', id: 't3', steps: [succeededAttempt3] },
      { kind: 'answer', id: 'a1', text: 'Updated your Folio.' },
    ];

    const trace = buildActivityTrace({ segments, isMessageStreaming: false });
    expect(trace).not.toBeNull();
    expect(trace!.isLive).toBe(false);
    expect(trace!.headerLabel).toBe('Updated folio');
    expect(trace!.unrecoveredErrorCount).toBe(0);
    expect(trace!.warningBadge).toBeUndefined();
    expect(trace!.entries).toHaveLength(6);
    const toolEntries = trace!.entries.filter((e) => e.kind === 'tool');
    expect(toolEntries[0].recovered).toBe(true);
    expect(toolEntries[1].recovered).toBe(true);
    expect(toolEntries[2].recovered).toBeUndefined();
  });

  it('surfaces top-level warning badge when an error is NOT recovered by a later call to the same tool', () => {
    const unrecoveredError = formatToolStep({
      id: 'tc-err',
      name: 'get_token_price',
      state: 'output-available',
      input: { query: 'UNKNOWN' },
      output: { error: 'Token not found' },
    });
    const trace = buildActivityTrace({
      segments: [{ kind: 'tools', id: 't1', steps: [unrecoveredError] }],
      isMessageStreaming: false,
    });
    expect(trace!.unrecoveredErrorCount).toBe(1);
    expect(trace!.warningBadge).toBe('1 warning');
  });

  it('updates live header in place from Thinking… to active tool label and deduplicates repeated tool labels on finish', () => {
    const runningTool = formatToolStep({
      id: 'tc-run',
      name: 'create_or_replace_portfolio_page',
      state: 'input-available',
      input: { title: 'ETH Monitor' },
    });
    const liveTrace = buildActivityTrace({
      segments: [
        { kind: 'reasoning', id: 'r1', text: 'Planning ETH folio' },
        { kind: 'tools', id: 't1', steps: [runningTool] },
      ],
      isMessageStreaming: true,
    });
    expect(liveTrace!.isLive).toBe(true);
    expect(liveTrace!.hasActiveTool).toBe(true);
    expect(liveTrace!.headerLabel).toBe('Drafting "ETH Monitor"…');

    const donePrice = formatToolStep({
      id: 'tc-p',
      name: 'get_token_price',
      state: 'output-available',
      input: { query: 'ETH' },
      output: { symbol: 'ETH', priceUsd: 3200 },
    });
    const doneFolio = formatToolStep({
      id: 'tc-f',
      name: 'create_or_replace_portfolio_page',
      state: 'output-available',
      output: { title: 'ETH Monitor', wallets: [], blockOutline: [{ id: 't1', type: 'token-chart' }] },
    });
    const settledTrace = buildActivityTrace({
      segments: [
        { kind: 'reasoning', id: 'r1', text: 'Checking ETH then building folio.' },
        { kind: 'tools', id: 't1', steps: [donePrice, doneFolio] },
      ],
      isMessageStreaming: false,
    });
    expect(settledTrace!.isLive).toBe(false);
    expect(settledTrace!.headerLabel).toBe('Checked ETH price · Built folio');
  });
});

describe('pickChatLandingContent & nextChatLandingSeed', () => {
  it('returns deterministic curated headline and 4 distinct capability lanes for any seed', () => {
    const first = pickChatLandingContent(42);
    const repeat = pickChatLandingContent(42);
    expect(first).toEqual(repeat);
    expect(CHAT_LANDING_HEADLINES).toContain(first.headline);
    expect(first.starters).toHaveLength(4);
    expect(first.starters.map((s) => s.icon)).toEqual(['wallet', 'compare', 'folio', 'market']);
    expect(new Set(first.starters.map((s) => s.prompt)).size).toBe(4);
  });

  it('handles negative and non-finite seeds cleanly without throwing', () => {
    const neg = pickChatLandingContent(-17);
    const nan = pickChatLandingContent(Number.NaN);
    expect(CHAT_LANDING_HEADLINES).toContain(neg.headline);
    expect(CHAT_LANDING_HEADLINES).toContain(nan.headline);
    expect(neg.starters).toHaveLength(4);
    expect(nan.starters).toHaveLength(4);
  });

  it('rotates headlines and prompts across seeds and guarantees a new headline on nextChatLandingSeed', () => {
    const seenHeadlines = new Set<string>();
    const seenPrompts = new Set<string>();
    for (let seed = 0; seed < 24; seed += 1) {
      const content = pickChatLandingContent(seed);
      seenHeadlines.add(content.headline);
      for (const starter of content.starters) seenPrompts.add(starter.prompt);
    }
    expect(seenHeadlines.size).toBe(CHAT_LANDING_HEADLINES.length);
    expect(seenPrompts.size).toBeGreaterThanOrEqual(12);

    for (let seed = 0; seed < 12; seed += 1) {
      const current = pickChatLandingContent(seed);
      const nextSeed = nextChatLandingSeed(seed);
      const next = pickChatLandingContent(nextSeed);
      expect(next.headline).not.toBe(current.headline);
    }
  });
});
