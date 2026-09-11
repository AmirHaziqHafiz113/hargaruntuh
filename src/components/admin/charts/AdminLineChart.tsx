"use client";

export interface AdminLineChartPoint {
  /** Short, pre-formatted x-axis label, e.g. "23 Aug". */
  x: string;
  /** A stable per-point key (e.g. an ISO date) — used as the React key, never displayed. */
  key: string;
  /** One numeric value per series key (see AdminLineChartSeries.key below). */
  values: Record<string, number>;
}

export interface AdminLineChartSeries {
  /** Matches a key in every point's `values`. */
  key: string;
  label: string;
  /** A hex color string, computed server-side — never a Tailwind class name (SVG `stroke`/`fill` need a real color value). */
  color: string;
  /** Dashed stroke for a secondary series — purely cosmetic, defaults to solid. */
  dashed?: boolean;
}

interface AdminLineChartProps {
  points: AdminLineChartPoint[];
  series: AdminLineChartSeries[];
  emptyMessage: string;
}

const CHART_HEIGHT = 120;
const CHART_WIDTH = 600;
const PADDING_X = 4;

/**
 * Dependency-free, "use client" multi-series SVG line chart — extends this
 * codebase's existing hand-rolled SVG chart convention (see the prior
 * AdminAnalyticsTrendChart) rather than adding a new charting dependency of
 * unverified bundle/build impact on this project's Vinext/Cloudflare stack.
 * Generic over an arbitrary number of named series (originally built for
 * exactly two — Total Clicks/Unique Visitors — generalized for reuse by
 * Admin Product Freshness & Cost Monitoring's "API Usage by Day" chart,
 * task Part D section 11: "Reuse AdminLineChart... do not add another
 * chart library"). Every prop here is a plain string/number/array/object —
 * see chart-dtos.test.ts's/admin-line-chart-props.test.ts's serialization
 * regression tests (task section 15/Q).
 */
export function AdminLineChart({ points, series, emptyMessage }: AdminLineChartProps) {
  if (points.length === 0 || series.length === 0) {
    return <p className="text-sm text-ink-500">{emptyMessage}</p>;
  }

  const maxValue = Math.max(1, ...points.flatMap((point) => series.map((s) => point.values[s.key] ?? 0)));
  const usableWidth = CHART_WIDTH - PADDING_X * 2;
  const stepX = points.length > 1 ? usableWidth / (points.length - 1) : 0;

  const xFor = (index: number) => PADDING_X + index * stepX;
  const yFor = (value: number) => CHART_HEIGHT - (value / maxValue) * (CHART_HEIGHT - 8) - 4;

  const pathFor = (seriesKey: string) =>
    points.map((point, index) => `${index === 0 ? "M" : "L"}${xFor(index).toFixed(1)},${yFor(point.values[seriesKey] ?? 0).toFixed(1)}`).join(" ");

  const tooltipFor = (point: AdminLineChartPoint) =>
    `${point.x}: ${series.map((s) => `${s.label} ${(point.values[s.key] ?? 0).toLocaleString("en-US")}`).join(", ")}`;

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-4 text-xs text-ink-500">
        {series.map((s) => (
          <span key={s.key} className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.color }} /> {s.label}
          </span>
        ))}
      </div>

      <svg role="img" aria-label="Trend over time" viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`} preserveAspectRatio="none" className="h-40 w-full">
        {series.map((s) => (
          <path
            key={s.key}
            d={pathFor(s.key)}
            fill="none"
            stroke={s.color}
            strokeWidth={2}
            strokeDasharray={s.dashed ? "4 3" : undefined}
            vectorEffect="non-scaling-stroke"
          />
        ))}

        {points.map((point, index) => (
          <g key={point.key}>
            {series.map((s) => (
              <circle key={s.key} cx={xFor(index)} cy={yFor(point.values[s.key] ?? 0)} r={2.5} style={{ fill: s.color }}>
                <title>{tooltipFor(point)}</title>
              </circle>
            ))}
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
