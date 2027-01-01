import { describe, expect, it } from 'vitest';
import {
  clampAgentWidth,
  getDefaultDockedWidth,
  getMaxAgentWidth,
  getMinAgentWidth,
  getMinHostWidth,
  MAX_AGENT_WIDTH,
  MIN_AGENT_WIDTH,
  MIN_HOST_WIDTH,
  MIN_NARROW_AGENT_WIDTH,
} from './page-controller';

describe('docked split-pane width sizing', () => {
  it('uses narrow docked defaults (300px..380px) across 768..1023px and standard defaults (340px..460px) at >= 1024px', () => {
    expect(getMinAgentWidth(768)).toBe(MIN_NARROW_AGENT_WIDTH);
    expect(getMinAgentWidth(960)).toBe(MIN_NARROW_AGENT_WIDTH);
    expect(getMinAgentWidth(1023)).toBe(MIN_NARROW_AGENT_WIDTH);
    expect(getMinAgentWidth(1024)).toBe(MIN_AGENT_WIDTH);
    expect(getMinAgentWidth(1440)).toBe(MIN_AGENT_WIDTH);
    expect(getMinAgentWidth(0)).toBe(MIN_AGENT_WIDTH);

    expect(getDefaultDockedWidth(768)).toBe(300);
    expect(getDefaultDockedWidth(820)).toBe(300);
    expect(getDefaultDockedWidth(960)).toBe(326);
    expect(getDefaultDockedWidth(1023)).toBe(348);
    expect(getDefaultDockedWidth(1024)).toBe(340);
    expect(getDefaultDockedWidth(1280)).toBe(358);
    expect(getDefaultDockedWidth(1440)).toBe(403);
    expect(getDefaultDockedWidth(1600)).toBe(448);
    expect(getDefaultDockedWidth(1920)).toBe(460);
  });

  it('preserves a proportional minimum host width below 1024px and 540px at >= 1024px', () => {
    expect(getMinHostWidth(768)).toBe(422);
    expect(getMinHostWidth(820)).toBe(451);
    expect(getMinHostWidth(960)).toBe(528);
    expect(getMinHostWidth(1023)).toBe(MIN_HOST_WIDTH);
    expect(getMinHostWidth(1024)).toBe(MIN_HOST_WIDTH);
    expect(getMinHostWidth(1440)).toBe(MIN_HOST_WIDTH);

    expect(getMaxAgentWidth(768)).toBe(346);
    expect(getMaxAgentWidth(960)).toBe(432);
    expect(getMaxAgentWidth(1024)).toBe(484);
    expect(getMaxAgentWidth(1100)).toBe(560);
    expect(getMaxAgentWidth(1440)).toBe(MAX_AGENT_WIDTH);
    expect(getMaxAgentWidth(0)).toBe(MAX_AGENT_WIDTH);
  });

  it('auto-clamps a wide saved width cleanly when shrinking down to 960px or 768px and preserves narrow saved widths', () => {
    expect(clampAgentWidth(600, 1440)).toBe(600);
    expect(clampAgentWidth(600, 1024)).toBe(484);
    expect(clampAgentWidth(600, 960)).toBe(432);
    expect(clampAgentWidth(600, 768)).toBe(346);

    // Every docked viewport leaves >= getMinHostWidth for the left pane
    for (const vp of [768, 820, 900, 960, 1023, 1024, 1100, 1280, 1440, 1600]) {
      const clamped = clampAgentWidth(900, vp);
      expect(vp - clamped).toBeGreaterThanOrEqual(getMinHostWidth(vp));
      expect(clamped).toBeGreaterThanOrEqual(getMinAgentWidth(vp));
      expect(getDefaultDockedWidth(vp)).toBeLessThanOrEqual(getMaxAgentWidth(vp));
    }

    // Narrow saved width (310px) stays 310px at 768px and upgrades to 340px on >= 1024px
    expect(clampAgentWidth(310, 768)).toBe(310);
    expect(clampAgentWidth(310, 960)).toBe(310);
    expect(clampAgentWidth(310, 1280)).toBe(340);
  });
});
