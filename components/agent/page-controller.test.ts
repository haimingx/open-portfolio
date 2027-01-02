import { describe, expect, it } from 'vitest';
import {
  clampAgentWidth,
  getMaxAgentWidth,
  MAX_AGENT_WIDTH,
  MIN_AGENT_WIDTH,
  MIN_HOST_WIDTH,
  shouldCloseOnEscape,
} from './page-controller';
import {
  reorderBlockIds,
  toActivePageDraftContext,
  type PageStudioPageSummary,
} from './use-page-studio';
import {
  clampSidebarWidth,
  DEFAULT_SIDEBAR_WIDTH,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
} from './workspace-sidebar';

describe('docked split-pane continuous width sizing', () => {
  it('enforces one continuous bound [300px, min(880px, viewport - 440px)] with zero 1024px discontinuity', () => {
    expect(MIN_AGENT_WIDTH).toBe(300);
    expect(MAX_AGENT_WIDTH).toBe(880);
    expect(MIN_HOST_WIDTH).toBe(440);

    expect(getMaxAgentWidth(768)).toBe(328);
    expect(getMaxAgentWidth(960)).toBe(520);
    expect(getMaxAgentWidth(1023)).toBe(583);
    expect(getMaxAgentWidth(1024)).toBe(584);
    expect(getMaxAgentWidth(1100)).toBe(660);
    expect(getMaxAgentWidth(1320)).toBe(MAX_AGENT_WIDTH);
    expect(getMaxAgentWidth(1440)).toBe(MAX_AGENT_WIDTH);
    expect(getMaxAgentWidth(0)).toBe(MAX_AGENT_WIDTH);

    // Strictly monotonic as viewport grows across 768..1920px (no 1024px jump)
    let prev = 0;
    for (const vp of [768, 820, 960, 1023, 1024, 1100, 1280, 1440, 1600, 1920]) {
      const maxW = getMaxAgentWidth(vp);
      expect(maxW).toBeGreaterThanOrEqual(prev);
      prev = maxW;
    }
  });

  it('clamps saved widths cleanly across docked viewports while always reserving >= 440px for the host pane', () => {
    expect(clampAgentWidth(600, 1440)).toBe(600);
    expect(clampAgentWidth(600, 1024)).toBe(584);
    expect(clampAgentWidth(600, 960)).toBe(520);
    expect(clampAgentWidth(600, 768)).toBe(328);

    // Narrow saved width (310px) stays consistent across all docked viewports
    expect(clampAgentWidth(310, 768)).toBe(310);
    expect(clampAgentWidth(310, 960)).toBe(310);
    expect(clampAgentWidth(310, 1280)).toBe(310);
    expect(clampAgentWidth(200, 1280)).toBe(MIN_AGENT_WIDTH);

    for (const vp of [768, 820, 900, 960, 1023, 1024, 1100, 1280, 1440, 1600]) {
      const clamped = clampAgentWidth(900, vp);
      expect(vp - clamped).toBeGreaterThanOrEqual(MIN_HOST_WIDTH);
      expect(clamped).toBeGreaterThanOrEqual(MIN_AGENT_WIDTH);
      expect(clamped).toBeLessThanOrEqual(MAX_AGENT_WIDTH);
    }
  });
});

describe('docked assistant transitions & Folio studio helpers', () => {
  it('preserves layered Escape order: top-layer dialog/popover -> History -> close docked', () => {
    expect(
      shouldCloseOnEscape(true, { hasTopLayerOverlay: true, historyOpen: true }),
    ).toEqual({ handled: false, closeHistory: false, closeDrawer: false });

    expect(
      shouldCloseOnEscape(true, { hasTopLayerOverlay: false, historyOpen: true }),
    ).toEqual({ handled: true, closeHistory: true, closeDrawer: false });

    expect(
      shouldCloseOnEscape(true, { hasTopLayerOverlay: false, historyOpen: false }),
    ).toEqual({ handled: true, closeHistory: false, closeDrawer: true });

    expect(
      shouldCloseOnEscape(false, { hasTopLayerOverlay: false, historyOpen: false }),
    ).toEqual({ handled: false, closeHistory: false, closeDrawer: false });
  });

  it('clamps /chat left sidebar resize width within [220px, 420px] with 280px default', () => {
    expect(DEFAULT_SIDEBAR_WIDTH).toBe(280);
    expect(MIN_SIDEBAR_WIDTH).toBe(220);
    expect(MAX_SIDEBAR_WIDTH).toBe(420);
    expect(clampSidebarWidth(150)).toBe(220);
    expect(clampSidebarWidth(340)).toBe(340);
    expect(clampSidebarWidth(600)).toBe(420);
    expect(clampSidebarWidth(Number.NaN)).toBe(280);
  });

  it('reorders block IDs safely and projects PageStudioPageSummary into ActivePageDraftContext', () => {
    expect(reorderBlockIds(['a', 'b', 'c'], 'b', 'up')).toEqual(['b', 'a', 'c']);
    expect(reorderBlockIds(['a', 'b', 'c'], 'b', 'down')).toEqual(['a', 'c', 'b']);
    expect(reorderBlockIds(['a', 'b', 'c'], 'a', 'up')).toBeNull();
    expect(reorderBlockIds(['a', 'b', 'c'], 'c', 'down')).toBeNull();
    expect(reorderBlockIds(['a', 'b', 'c'], 'missing', 'up')).toBeNull();

    const samplePage: PageStudioPageSummary = {
      id: 'page-1',
      slug: 'abc123def456',
      sourceSessionId: 'sess-1',
      title: 'Treasury Brief',
      visibility: 'draft',
      primaryAddress: '0x00000000000000000000000000000000000000aa',
      walletAddresses: ['0x00000000000000000000000000000000000000aa'],
      specVersion: 1,
      spec: {
        schemaVersion: 1,
        title: 'Treasury Brief',
        theme: { palette: 'soft', colorMode: 'auto' },
        wallets: [
          {
            id: 'w1',
            address: '0x00000000000000000000000000000000000000aa',
            ensName: 'alice.eth',
            label: 'Core',
          },
        ],
        hero: { mode: 'value', scope: 'primary', showCurve: true },
        blocks: [
          { id: 'chains', type: 'chain-strata', title: 'Chains', walletId: 'all', variant: 'layers' },
          { id: 'notes', type: 'narrative', title: 'Notes', tone: 'editorial', markdown: 'Hello.' },
        ],
      },
      revision: 3,
      isTemplate: false,
      publishedAt: null,
      expiresAt: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:01:00.000Z',
    };

    expect(toActivePageDraftContext(samplePage)).toEqual({
      pageId: 'page-1',
      slug: 'abc123def456',
      revision: 3,
      visibility: 'draft',
      title: 'Treasury Brief',
      theme: { palette: 'soft', colorMode: 'auto' },
      wallets: [
        {
          id: 'w1',
          address: '0x00000000000000000000000000000000000000aa',
          ensName: 'alice.eth',
          label: 'Core',
        },
      ],
      blocks: [
        { id: 'chains', type: 'chain-strata', title: 'Chains', walletId: 'all' },
        { id: 'notes', type: 'narrative', title: 'Notes' },
      ],
    });
  });
});
