import { describe, expect, it } from 'vitest';
import {
  computeSeriesDeltaPct,
  resolveDeltaTone,
  resolveSeriesTrend,
} from './trend';

describe('resolveDeltaTone', () => {
  it('returns up for positive numbers and down for negative numbers', () => {
    expect(resolveDeltaTone(0.01)).toBe('up');
    expect(resolveDeltaTone(245.5)).toBe('up');
    expect(resolveDeltaTone(-0.0001)).toBe('down');
    expect(resolveDeltaTone(-90.19)).toBe('down');
  });

  it('returns flat for zero, -0, null, undefined, NaN, and Infinity', () => {
    expect(resolveDeltaTone(0)).toBe('flat');
    expect(resolveDeltaTone(-0)).toBe('flat');
    expect(resolveDeltaTone(null)).toBe('flat');
    expect(resolveDeltaTone(undefined)).toBe('flat');
    expect(resolveDeltaTone(Number.NaN)).toBe('flat');
    expect(resolveDeltaTone(Number.POSITIVE_INFINITY)).toBe('flat');
    expect(resolveDeltaTone(Number.NEGATIVE_INFINITY)).toBe('flat');
  });
});

describe('resolveSeriesTrend', () => {
  it('compares first and last finite points for both numeric and object series', () => {
    expect(resolveSeriesTrend([100, 95, 112])).toBe('up');
    expect(resolveSeriesTrend([1613.43, 1580, 1523.24])).toBe('down');
    expect(resolveSeriesTrend([{ value: 10 }, { value: 12 }, { value: 10 }])).toBe('flat');
  });

  it('returns flat for empty, single-point, or non-finite-only series', () => {
    expect(resolveSeriesTrend([])).toBe('flat');
    expect(resolveSeriesTrend([1523.24])).toBe('flat');
    expect(resolveSeriesTrend([{ value: 100 }])).toBe('flat');
    expect(resolveSeriesTrend([{ value: null }, { value: undefined }, { value: Number.NaN }])).toBe('flat');
    expect(resolveSeriesTrend([{ value: null }, { value: 50 }, { value: Number.NaN }])).toBe('flat');
  });

  it('ignores non-finite entries when resolving endpoints', () => {
    expect(
      resolveSeriesTrend([{ value: null }, { value: 100 }, { value: Number.NaN }, { value: 125 }]),
    ).toBe('up');
    expect(
      resolveSeriesTrend([{ value: 200 }, { value: undefined }, { value: 150 }, { value: null }]),
    ).toBe('down');
  });
});

describe('computeSeriesDeltaPct', () => {
  it('computes accurate percentage change and returns null for invalid or non-positive starts', () => {
    expect(computeSeriesDeltaPct([100, 125])).toBeCloseTo(25, 6);
    expect(computeSeriesDeltaPct([{ value: 200 }, { value: 180 }])).toBeCloseTo(-10, 6);
    expect(computeSeriesDeltaPct([{ value: 0 }, { value: 10 }])).toBeNull();
    expect(computeSeriesDeltaPct([{ value: -5 }, { value: 10 }])).toBeNull();
    expect(computeSeriesDeltaPct([{ value: 10 }])).toBeNull();
    expect(computeSeriesDeltaPct([])).toBeNull();
  });
});
