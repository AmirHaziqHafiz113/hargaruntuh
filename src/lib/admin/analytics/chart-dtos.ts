/**
 * Pure transforms from already-computed analytics aggregates into plain,
 * fully-serializable chart DTOs — the ONLY shapes ever passed as props into
 * a chart Client Component (src/components/admin/charts/*). No database, no
 * Next.js types, no functions/Dates/class instances anywhere in a returned
 * value: every field is a string, number, boolean, or a plain
 * array/object of those (task section 15 — this is what makes the
 * regression test in chart-dtos.test.ts meaningful).
 *
 * All formatting (locale-aware number grouping, percentage strings) happens
 * HERE, server-side, into plain pre-formatted strings — never inside a
 * client chart component, which never receives a formatter callback.
 */

import type { AdminLineChartPoint, AdminLineChartSeries } from "@/components/admin/charts/AdminLineChart";

import type { AdminAnalyticsDailyClickRow, AdminAnalyticsLabeledEntry } from "./types";

function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

// -----------------------------------------------------------------------------
// Line chart — Click Activity (task section 5)
// -----------------------------------------------------------------------------

export const CLICK_ACTIVITY_SERIES: AdminLineChartSeries[] = [
  { key: "totalClicks", label: "Total Clicks", color: "#2563eb" },
  { key: "uniqueVisitors", label: "Unique Visitors", color: "#10b981", dashed: true },
];

export interface AdminLineChartData {
  points: AdminLineChartPoint[];
  series: AdminLineChartSeries[];
  emptyMessage: string;
}

/** Task section 5: Click Activity line chart, X=date, series=Total Clicks + Unique Visitors. Never interpolates — a day with zero clicks is a real 0, already guaranteed by buildRangeDailySeries's gap-filling. */
export function toClickActivityLineChart(days: readonly AdminAnalyticsDailyClickRow[]): AdminLineChartData {
  return {
    points: days.map((day) => ({
      x: shortDayLabel(day.date),
      key: day.date,
      values: { totalClicks: day.totalClicks, uniqueVisitors: day.uniqueClicks },
    })),
    series: CLICK_ACTIVITY_SERIES,
    emptyMessage: "No click data for this period yet.",
  };
}

function shortDayLabel(isoDate: string): string {
  const [, month, day] = isoDate.split("-");

  const MONTH_ABBREVIATIONS = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  const monthIndex = Number(month) - 1;

  return `${Number(day)} ${MONTH_ABBREVIATIONS[monthIndex] ?? month}`;
}

// -----------------------------------------------------------------------------
// Bar chart — rankings/comparisons (Top Products, Top Deals, Marketplaces, Campaigns)
// -----------------------------------------------------------------------------

export interface ChartBarItem {
  /** Stable identity for the item (e.g. listingId/dealId/marketplaceSlug) — used as the React key, never displayed. */
  id: string;
  /** Full, untruncated label — the chart component may visually truncate, but always keeps this for its tooltip/title. */
  label: string;
  value: number;
  /** Pre-formatted, e.g. "1,284 clicks" — computed here, never inside the client component. */
  displayValue: string;
}

export interface AdminBarChartData {
  items: ChartBarItem[];
  emptyMessage: string;
}

export function toBarChartData(
  entries: ReadonlyArray<{ id: string; label: string; value: number }>,
  valueSuffix: string,
  emptyMessage: string
): AdminBarChartData {
  return {
    items: entries.map((entry) => ({
      id: entry.id,
      label: entry.label,
      value: entry.value,
      displayValue: `${formatCount(entry.value)} ${valueSuffix}`,
    })),
    emptyMessage,
  };
}

// -----------------------------------------------------------------------------
// Donut chart — part-to-whole distributions (Traffic Sources, Device Mix)
// -----------------------------------------------------------------------------

export interface ChartDonutSlice {
  label: string;
  value: number;
  /** 0-100, one decimal place. */
  percentage: number;
  /** Pre-formatted, e.g. "46.2% · 1,284 clicks". */
  displayValue: string;
  /** A fixed hex color from DONUT_PALETTE, assigned deterministically by rank. */
  color: string;
}

export interface AdminDonutChartData {
  slices: ChartDonutSlice[];
  emptyMessage: string;
}

/**
 * A restrained, colorblind-considerate qualitative palette — brand color
 * first, then muted neutrals/accents. Assigned by RANK (largest slice first,
 * already the order `entries` arrives in from aggregateBy*), never by a hash
 * of the label, so the same source/device always gets a stable color across
 * a session as long as its rank doesn't change — an accepted, documented
 * tradeoff over a label->color map that would need to grow forever as new
 * sources appear.
 */
const DONUT_PALETTE = ["#2563eb", "#16a34a", "#d97706", "#dc2626", "#7c3aed", "#0891b2", "#6b7280"];

/** Slices smaller than this share of the total get folded into "Other" — a documented, deterministic rule (task section 6: "group genuinely minor values under Other using a deterministic documented rule"), never a fabricated category. */
const OTHER_GROUPING_THRESHOLD_PERCENT = 3;

/** Caller passes entries already sorted descending by clicks (every aggregateBy* function in aggregate.ts already returns that order). */
export function toDonutChartData(
  entries: readonly AdminAnalyticsLabeledEntry[],
  unattributedLabel: string,
  emptyMessage: string
): AdminDonutChartData {
  const total = entries.reduce((sum, entry) => sum + entry.clicks, 0);

  if (total === 0) {
    return { slices: [], emptyMessage };
  }

  const major = entries.filter((entry) => entry.percentage >= OTHER_GROUPING_THRESHOLD_PERCENT);
  const minor = entries.filter((entry) => entry.percentage < OTHER_GROUPING_THRESHOLD_PERCENT);

  const otherClicks = minor.reduce((sum, entry) => sum + entry.clicks, 0);
  const otherPercentage = minor.reduce((sum, entry) => sum + entry.percentage, 0);

  const labeled = major.map((entry) => ({
    label: entry.label ?? unattributedLabel,
    clicks: entry.clicks,
    percentage: entry.percentage,
  }));

  if (otherClicks > 0) {
    labeled.push({ label: "Other", clicks: otherClicks, percentage: Math.round(otherPercentage * 10) / 10 });
  }

  return {
    slices: labeled.map((entry, index) => ({
      label: entry.label,
      value: entry.clicks,
      percentage: entry.percentage,
      displayValue: `${entry.percentage.toFixed(1)}% · ${formatCount(entry.clicks)} clicks`,
      color: DONUT_PALETTE[index % DONUT_PALETTE.length],
    })),
    emptyMessage,
  };
}

// -----------------------------------------------------------------------------
// KPI "vs previous period" note (task section 4)
// -----------------------------------------------------------------------------

/** `null` when there is no previous-period data to compare against (never a fabricated 0%/∞%) — the caller then omits the trend note entirely. */
export function formatPeriodOverPeriodChange(currentTotal: number, previousTotal: number): string | null {
  if (previousTotal <= 0) {
    return null;
  }

  const changePercent = Math.round(((currentTotal - previousTotal) / previousTotal) * 100);
  const sign = changePercent > 0 ? "+" : "";

  return `${sign}${changePercent}% vs previous period`;
}
