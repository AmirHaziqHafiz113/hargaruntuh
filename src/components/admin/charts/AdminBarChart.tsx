"use client";

import type { ChartBarItem } from "@/lib/admin/analytics/chart-dtos";

interface AdminBarChartProps {
  items: ChartBarItem[];
  emptyMessage: string;
  /** "horizontal" for rankings with long labels (Top Products, Top Deals) — task section 8/9: "if there are more than ~6 entries, use a horizontal bar chart." */
  orientation?: "vertical" | "horizontal";
}

/**
 * Dependency-free, "use client" bar chart for rankings/comparisons — all
 * values arrive pre-formatted from the server (see toBarChartData,
 * chart-dtos.ts); this component never formats a number itself, and never
 * receives a function prop (task section 15).
 */
export function AdminBarChart({ items, emptyMessage, orientation = "horizontal" }: AdminBarChartProps) {
  if (items.length === 0) {
    return <p className="text-sm text-ink-500">{emptyMessage}</p>;
  }

  const maxValue = Math.max(1, ...items.map((item) => item.value));

  if (orientation === "horizontal") {
    return (
      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item.id} title={item.label}>
            <div className="mb-1 flex items-center justify-between gap-2 text-sm">
              <span className="truncate text-ink-900">{item.label}</span>
              <span className="shrink-0 tabular-nums text-ink-500">{item.displayValue}</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-canvas">
              <div className="h-full rounded-full bg-brand-500" style={{ width: `${(item.value / maxValue) * 100}%` }} />
            </div>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="flex h-40 items-end gap-2">
      {items.map((item) => (
        <div key={item.id} className="flex flex-1 flex-col items-center gap-1" title={`${item.label}: ${item.displayValue}`}>
          <div className="flex h-32 w-full items-end">
            <div className="w-full rounded-t-md bg-brand-500" style={{ height: `${Math.max(2, (item.value / maxValue) * 100)}%` }} />
          </div>
          <span className="w-full truncate text-center text-[10px] text-ink-500">{item.label}</span>
        </div>
      ))}
    </div>
  );
}
