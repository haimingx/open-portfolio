export type TrendDirection = 'up' | 'down' | 'flat';

export interface SeriesValuePoint {
  value: number | null | undefined;
}

/**
 * Classifies a signed numeric delta into a semantic financial trend direction.
 * Returns 'flat' for null, undefined, non-finite values, or exact 0.
 */
export function resolveDeltaTone(value: number | null | undefined): TrendDirection {
  if (typeof value !== 'number' || !Number.isFinite(value) || value === 0) {
    return 'flat';
  }
  return value > 0 ? 'up' : 'down';
}

function extractEndpoints(
  points: ReadonlyArray<SeriesValuePoint | number>,
): { first: number; last: number; count: number } | null {
  let first: number | null = null;
  let last: number | null = null;
  let count = 0;

  for (const pt of points) {
    const val = typeof pt === 'number' ? pt : pt?.value;
    if (typeof val !== 'number' || !Number.isFinite(val)) continue;
    if (first === null) first = val;
    last = val;
    count += 1;
  }

  if (first === null || last === null || count < 2) return null;
  return { first, last, count };
}

/**
 * Classifies a chronological value series by comparing its first and last finite points.
 * Returns 'flat' when fewer than 2 finite points exist or start equals end.
 */
export function resolveSeriesTrend(
  points: ReadonlyArray<SeriesValuePoint | number>,
): TrendDirection {
  const endpoints = extractEndpoints(points);
  if (!endpoints) return 'flat';
  if (endpoints.last > endpoints.first) return 'up';
  if (endpoints.last < endpoints.first) return 'down';
  return 'flat';
}

/**
 * Computes percentage change across a series from first finite point to last finite point.
 * Returns null when fewer than 2 finite points exist or the opening value is <= 0.
 */
export function computeSeriesDeltaPct(
  points: ReadonlyArray<SeriesValuePoint | number>,
): number | null {
  const endpoints = extractEndpoints(points);
  if (!endpoints || endpoints.first <= 0) return null;
  return ((endpoints.last - endpoints.first) / endpoints.first) * 100;
}
