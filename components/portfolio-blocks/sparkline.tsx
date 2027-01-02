'use client';

import {
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { resolveSeriesTrend, type TrendDirection } from './trend';

export interface SparklinePoint {
  value: number;
  time?: string | null;
}

export interface SparklineScrubState {
  index: number;
  value: number;
  time?: string | null;
  label: string;
}

export interface EditorialSparklineProps {
  points: ReadonlyArray<SparklinePoint>;
  highValue?: number | null;
  lowValue?: number | null;
  trend?: TrendDirection;
  showOpenReference?: boolean;
  formatAxisValue: (value: number) => ReactNode;
  formatAxisLabel?: (time: string) => string;
  formatScrubLabel?: (time: string) => string;
  onScrubChange?: (state: SparklineScrubState | null) => void;
}

const TOP_Y = 6;
const MID_Y = 50;
const BOTTOM_Y = 94;
const SPAN_Y = BOTTOM_Y - TOP_Y;
const TOUCH_GESTURE_SLOP_PX = 6;

const utcMonthDay = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  month: 'short',
  day: 'numeric',
});

export function formatSparkDayUtc(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  return utcMonthDay.format(new Date(ts));
}

export function formatSparkDateTimeUtc(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  const day = utcMonthDay.format(d);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${day} · ${hh}:${mm} UTC`;
}

function sampleDateTicks(
  coords: ReadonlyArray<{ time: string | null }>,
  count: number,
  formatLabel: (time: string) => string,
): string[] {
  if (coords.length < 2) return [];
  const last = coords.length - 1;
  const indices: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const idx = Math.round((i / (count - 1)) * last);
    if (indices[indices.length - 1] !== idx) indices.push(idx);
  }
  const labels: string[] = [];
  for (const idx of indices) {
    const raw = coords[idx]?.time;
    const text = raw ? formatLabel(raw) : '';
    if (text && labels[labels.length - 1] !== text) {
      labels.push(text);
    }
  }
  return labels;
}

export function EditorialSparkline({
  points,
  highValue,
  lowValue,
  trend,
  showOpenReference = true,
  formatAxisValue,
  formatAxisLabel = formatSparkDayUtc,
  formatScrubLabel = formatSparkDayUtc,
  onScrubChange,
}: EditorialSparklineProps) {
  const rawId = useId();
  const gradientId = `spark-area-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const plotRef = useRef<HTMLDivElement>(null);
  const touchGestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    mode: 'pending' | 'scrub' | 'scroll';
  } | null>(null);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const geometry = useMemo(() => {
    if (points.length < 2) return null;
    const values = points.map((p) => p.value);
    const seriesMin = Math.min(...values);
    const seriesMax = Math.max(...values);
    const railHigh =
      typeof highValue === 'number' && Number.isFinite(highValue)
        ? Math.max(seriesMax, highValue)
        : seriesMax;
    const railLow =
      typeof lowValue === 'number' && Number.isFinite(lowValue)
        ? Math.min(seriesMin, lowValue)
        : seriesMin;
    const railMid = (railHigh + railLow) / 2;
    const span = railHigh - railLow;

    const coords = points.map((pt, idx) => {
      const x = Number(((idx / (points.length - 1)) * 100).toFixed(2));
      const y =
        span === 0
          ? MID_Y
          : Number((BOTTOM_Y - ((pt.value - railLow) / span) * SPAN_Y).toFixed(2));
      return { x, y, value: pt.value, time: pt.time ?? null };
    });

    const linePath = coords
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${pt.x},${pt.y}`)
      .join(' ');
    const areaPath = `${linePath} L100,100 L0,100 Z`;

    return { coords, linePath, areaPath, railHigh, railMid, railLow };
  }, [points, highValue, lowValue]);

  if (!geometry) return null;

  const { coords, linePath, areaPath, railHigh, railMid, railLow } = geometry;
  const clampedActive =
    activeIndex !== null && activeIndex >= 0 && activeIndex < coords.length
      ? activeIndex
      : null;
  const activePoint = clampedActive !== null ? coords[clampedActive] : null;

  const wideTicks = sampleDateTicks(coords, 4, formatAxisLabel);
  const narrowTicks = sampleDateTicks(coords, 3, formatAxisLabel);
  const hasDateTicks = wideTicks.length > 0 || narrowTicks.length > 0;

  const updateScrubFromClientX = (clientX: number) => {
    const plot = plotRef.current;
    if (!plot) return;
    const rect = plot.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const nextIdx = Math.round(ratio * (coords.length - 1));
    if (nextIdx === activeIndex) return;
    setActiveIndex(nextIdx);
    const pt = coords[nextIdx];
    const label = pt.time ? formatScrubLabel(pt.time) : '';
    onScrubChange?.({
      index: nextIdx,
      value: pt.value,
      time: pt.time,
      label,
    });
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse') return;
    touchGestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      mode: 'pending',
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse') {
      updateScrubFromClientX(event.clientX);
      return;
    }
    const gesture = touchGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId || gesture.mode === 'scroll') return;

    if (gesture.mode === 'pending') {
      const dx = Math.abs(event.clientX - gesture.startX);
      const dy = Math.abs(event.clientY - gesture.startY);
      if (dx < TOUCH_GESTURE_SLOP_PX && dy < TOUCH_GESTURE_SLOP_PX) return;
      if (dy > dx) {
        gesture.mode = 'scroll';
        return;
      }
      gesture.mode = 'scrub';
    }
    updateScrubFromClientX(event.clientX);
  };

  const handlePointerLeave = () => {
    touchGestureRef.current = null;
    if (activeIndex !== null) {
      setActiveIndex(null);
    }
    onScrubChange?.(null);
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse') {
      handlePointerLeave();
    }
  };

  const firstPoint = coords[0] ?? null;
  const resolvedTrend: TrendDirection = trend ?? resolveSeriesTrend(points);
  const strokeColor = 'var(--spark-stroke, var(--ink))';
  const topFillOpacity = resolvedTrend === 'flat' ? '0.10' : '0.18';

  return (
    <div
      className="agent-spark-box"
      data-trend={resolvedTrend}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerLeave}
      onPointerCancel={handlePointerLeave}
    >
      <div className="agent-spark-plot" ref={plotRef}>
        <svg
          className="agent-spark-svg"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity={topFillOpacity} />
              <stop offset="100%" stopColor={strokeColor} stopOpacity="0" />
            </linearGradient>
          </defs>
          <line
            className="agent-spark-grid"
            x1="0"
            y1={TOP_Y}
            x2="100"
            y2={TOP_Y}
            stroke="var(--rule)"
            strokeOpacity="0.6"
            strokeWidth="1"
            strokeDasharray="2 2"
            vectorEffect="non-scaling-stroke"
          />
          <line
            className="agent-spark-grid"
            x1="0"
            y1={MID_Y}
            x2="100"
            y2={MID_Y}
            stroke="var(--rule)"
            strokeOpacity="0.6"
            strokeWidth="1"
            strokeDasharray="2 2"
            vectorEffect="non-scaling-stroke"
          />
          <line
            className="agent-spark-grid"
            x1="0"
            y1={BOTTOM_Y}
            x2="100"
            y2={BOTTOM_Y}
            stroke="var(--rule)"
            strokeOpacity="0.6"
            strokeWidth="1"
            strokeDasharray="2 2"
            vectorEffect="non-scaling-stroke"
          />
          {showOpenReference && firstPoint && (
            <line
              className="agent-spark-open-ref"
              data-ref="open"
              x1="0"
              y1={firstPoint.y}
              x2="100"
              y2={firstPoint.y}
              stroke="var(--spark-ref, var(--rule))"
              strokeWidth="1"
              strokeDasharray="2 3"
              vectorEffect="non-scaling-stroke"
            />
          )}
          <path
            className="agent-spark-area"
            d={areaPath}
            fill={`url(#${gradientId})`}
            stroke="none"
          />
          <path
            className="agent-spark-line"
            d={linePath}
            fill="none"
            stroke={strokeColor}
            strokeWidth="1.75"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>

        {activePoint && (
          <>
            <span
              className="agent-spark-guide"
              style={{ left: `${activePoint.x}%` }}
              aria-hidden="true"
            />
            <span
              className="agent-spark-dot"
              style={{ left: `${activePoint.x}%`, top: `${activePoint.y}%` }}
              aria-hidden="true"
            />
          </>
        )}
      </div>

      <div className="agent-spark-yaxis" aria-hidden="true">
        <span className="agent-spark-ytick">{formatAxisValue(railHigh)}</span>
        <span className="agent-spark-ytick">{formatAxisValue(railMid)}</span>
        <span className="agent-spark-ytick">{formatAxisValue(railLow)}</span>
      </div>

      {hasDateTicks && (
        <>
          <div className="agent-spark-xaxis agent-spark-xaxis-narrow" aria-hidden="true">
            {narrowTicks.map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
          <div className="agent-spark-xaxis agent-spark-xaxis-wide" aria-hidden="true">
            {wideTicks.map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
