import { describe, expect, it } from 'vitest';
import {
  canConsumeScrollDelta,
  SCROLL_BOUNDARY_EPSILON_PX,
  type ScrollMetrics,
} from './scroll-lock';

function makeMetrics(overrides: Partial<ScrollMetrics> = {}): ScrollMetrics {
  return {
    scrollTop: 0,
    scrollHeight: 400,
    clientHeight: 400,
    scrollLeft: 0,
    scrollWidth: 320,
    clientWidth: 320,
    ...overrides,
  };
}

describe('canConsumeScrollDelta', () => {
  it('rejects vertical scroll when the container does not overflow', () => {
    const emptyBody = makeMetrics({ scrollHeight: 400, clientHeight: 400 });
    expect(canConsumeScrollDelta(emptyBody, 0, 20)).toBe(false);
    expect(canConsumeScrollDelta(emptyBody, 0, -20)).toBe(false);

    const subPixel = makeMetrics({
      scrollHeight: 400 + SCROLL_BOUNDARY_EPSILON_PX,
      clientHeight: 400,
    });
    expect(canConsumeScrollDelta(subPixel, 0, 20)).toBe(false);
  });

  it('handles vertical top, middle, and bottom boundaries accurately', () => {
    const atTop = makeMetrics({ scrollTop: 0, scrollHeight: 1200, clientHeight: 400 });
    expect(canConsumeScrollDelta(atTop, 0, -24)).toBe(false);
    expect(canConsumeScrollDelta(atTop, 0, 24)).toBe(true);

    const inMiddle = makeMetrics({ scrollTop: 250, scrollHeight: 1200, clientHeight: 400 });
    expect(canConsumeScrollDelta(inMiddle, 0, -24)).toBe(true);
    expect(canConsumeScrollDelta(inMiddle, 0, 24)).toBe(true);

    const atBottom = makeMetrics({ scrollTop: 800, scrollHeight: 1200, clientHeight: 400 });
    expect(canConsumeScrollDelta(atBottom, 0, 24)).toBe(false);
    expect(canConsumeScrollDelta(atBottom, 0, -24)).toBe(true);

    const nearBottom = makeMetrics({
      scrollTop: 800 - SCROLL_BOUNDARY_EPSILON_PX,
      scrollHeight: 1200,
      clientHeight: 400,
    });
    expect(canConsumeScrollDelta(nearBottom, 0, 24)).toBe(false);
    expect(canConsumeScrollDelta(nearBottom, 0, -24)).toBe(true);
  });

  it('handles horizontal scroll containers such as overflowing code blocks', () => {
    const nonOverflowX = makeMetrics({ scrollWidth: 320, clientWidth: 320 });
    expect(canConsumeScrollDelta(nonOverflowX, 30, 0)).toBe(false);
    expect(canConsumeScrollDelta(nonOverflowX, -30, 0)).toBe(false);

    const atLeft = makeMetrics({ scrollLeft: 0, scrollWidth: 900, clientWidth: 320 });
    expect(canConsumeScrollDelta(atLeft, -30, 0)).toBe(false);
    expect(canConsumeScrollDelta(atLeft, 30, 0)).toBe(true);

    const midX = makeMetrics({ scrollLeft: 180, scrollWidth: 900, clientWidth: 320 });
    expect(canConsumeScrollDelta(midX, -30, 0)).toBe(true);
    expect(canConsumeScrollDelta(midX, 30, 0)).toBe(true);

    const atRight = makeMetrics({ scrollLeft: 580, scrollWidth: 900, clientWidth: 320 });
    expect(canConsumeScrollDelta(atRight, 30, 0)).toBe(false);
    expect(canConsumeScrollDelta(atRight, -30, 0)).toBe(true);
  });

  it('rejects zero deltas on both axes', () => {
    const overflowing = makeMetrics({
      scrollTop: 100,
      scrollHeight: 1000,
      clientHeight: 400,
      scrollLeft: 50,
      scrollWidth: 800,
      clientWidth: 320,
    });
    expect(canConsumeScrollDelta(overflowing, 0, 0)).toBe(false);
  });
});
