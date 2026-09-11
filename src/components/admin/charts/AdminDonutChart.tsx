"use client";

import type { ChartDonutSlice } from "@/lib/admin/analytics/chart-dtos";

interface AdminDonutChartProps {
  slices: ChartDonutSlice[];
  emptyMessage: string;
}

const SIZE = 120;
const RADIUS = 50;
const STROKE_WIDTH = 20;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/**
 * Dependency-free, "use client" donut chart built from stacked SVG circle
 * strokes (a standard technique — no path-arc math needed) — for
 * part-to-whole distributions only (Traffic Sources, Device Mix), never
 * used for time trends or rankings (task section 12's own "pie/donut only
 * for small-number part-to-whole" rule). Colors/percentages/display
 * strings all arrive pre-computed (toDonutChartData, chart-dtos.ts).
 */
export function AdminDonutChart({ slices, emptyMessage }: AdminDonutChartProps) {
  if (slices.length === 0) {
    return <p className="text-sm text-ink-500">{emptyMessage}</p>;
  }

  const cumulativePercents: number[] = [];

  slices.reduce((cumulative, slice) => {
    cumulativePercents.push(cumulative);

    return cumulative + slice.percentage;
  }, 0);

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      <svg role="img" aria-label="Distribution" viewBox={`0 0 ${SIZE} ${SIZE}`} className="h-32 w-32 shrink-0 -rotate-90">
        {slices.map((slice, index) => {
          const dashLength = (slice.percentage / 100) * CIRCUMFERENCE;
          const dashArray = `${dashLength} ${CIRCUMFERENCE - dashLength}`;
          const dashOffset = -((cumulativePercents[index] / 100) * CIRCUMFERENCE);

          return (
            <circle
              key={slice.label}
              cx={SIZE / 2}
              cy={SIZE / 2}
              r={RADIUS}
              fill="none"
              stroke={slice.color}
              strokeWidth={STROKE_WIDTH}
              strokeDasharray={dashArray}
              strokeDashoffset={dashOffset}
            >
              <title>
                {slice.label}: {slice.displayValue}
              </title>
            </circle>
          );
        })}
      </svg>

      <ul className="w-full space-y-1.5 text-sm">
        {slices.map((slice) => (
          <li key={slice.label} className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: slice.color }} />
              <span className="truncate text-ink-900">{slice.label}</span>
            </span>
            <span className="shrink-0 tabular-nums text-ink-500">{slice.displayValue}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
