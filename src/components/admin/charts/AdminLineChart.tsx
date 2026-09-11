"use client";

import type { ChartLinePoint } from "@/lib/admin/analytics/chart-dtos";

interface AdminLineChartProps {
  points: ChartLinePoint[];
  emptyMessage: string;
}

const CHART_HEIGHT = 120;
const CHART_WIDTH = 600;
const PADDING_X = 4;

/**
 * Dependency-free, "use client" multi-series SVG line chart (Total Clicks +
 * Unique Visitors) — extends this codebase's existing hand-rolled SVG chart
 * convention (see the prior AdminAnalyticsTrendChart) to a proper line
 * chart with two series, rather than adding a new charting dependency of
 * unverified bundle/build impact on this project's Vinext/Cloudflare stack
 * (task section 14 leaves that choice open: "prefer an existing suitable
 * library" first). Every prop here is a plain string/number/array — see
 * chart-dtos.test.ts's serialization regression test (task section 15).
 */
export function AdminLineChart({ points, emptyMessage }: AdminLineChartProps) {
  if (points.length === 0) {
    return <p className="text-sm text-ink-500">{emptyMessage}</p>;
  }

  const maxValue = Math.max(1, ...points.map((point) => Math.max(point.totalClicks, point.uniqueVisitors)));
  const usableWidth = CHART_WIDTH - PADDING_X * 2;
  const stepX = points.length > 1 ? usableWidth / (points.length - 1) : 0;

  const xFor = (index: number) => PADDING_X + index * stepX;
  const yFor = (value: number) => CHART_HEIGHT - (value / maxValue) * (CHART_HEIGHT - 8) - 4;

  const totalPath = points.map((point, index) => `${index === 0 ? "M" : "L"}${xFor(index).toFixed(1)},${yFor(point.totalClicks).toFixed(1)}`).join(" ");
  const uniquePath = points
    .map((point, index) => `${index === 0 ? "M" : "L"}${xFor(index).toFixed(1)},${yFor(point.uniqueVisitors).toFixed(1)}`)
    .join(" ");

  return (
    <div>
      <div className="mb-2 flex items-center gap-4 text-xs text-ink-500">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-brand-500" /> Total Clicks
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-emerald-500" /> Unique Visitors
        </span>
      </div>

      <svg role="img" aria-label="Click activity over time" viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`} preserveAspectRatio="none" className="h-40 w-full">
        <path d={totalPath} fill="none" stroke="#2563eb" strokeWidth={2} vectorEffect="non-scaling-stroke" />
        <path d={uniquePath} fill="none" stroke="#10b981" strokeWidth={2} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />

        {points.map((point, index) => (
          <g key={point.isoDate}>
            <circle cx={xFor(index)} cy={yFor(point.totalClicks)} r={2.5} className="fill-brand-500">
              <title>
                {point.x}: {point.totalClicks.toLocaleString("en-US")} total clicks, {point.uniqueVisitors.toLocaleString("en-US")} unique visitors
              </title>
            </circle>
            <circle cx={xFor(index)} cy={yFor(point.uniqueVisitors)} r={2} className="fill-emerald-500">
              <title>
                {point.x}: {point.totalClicks.toLocaleString("en-US")} total clicks, {point.uniqueVisitors.toLocaleString("en-US")} unique visitors
              </title>
            </circle>
          </g>
        ))}
      </svg>

      <div className="mt-1 flex justify-between text-[10px] text-ink-500">
        <span>{points[0].x}</span>
        {points.length > 1 ? <span>{points[points.length - 1].x}</span> : null}
      </div>
    </div>
  );
}
