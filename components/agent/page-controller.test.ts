import { describe, expect, it } from 'vitest';
import {
  clampAgentWidth,
  getMaxAgentWidth,
  MAX_AGENT_WIDTH,
  MIN_AGENT_WIDTH,
  MIN_HOST_WIDTH,
} from './page-controller';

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
