import Link from "next/link";

import { realMarketplaces } from "@/config/marketplaces";
import { ANALYTICS_RANGE_PRESETS, type AnalyticsRangePreset } from "@/lib/admin/analytics/date-range";
import { UNATTRIBUTED_FILTER_VALUE, type AdminAnalyticsSharedFilters } from "@/lib/admin/analytics/types";

const RANGE_LABELS: Record<AnalyticsRangePreset, string> = {
  today: "Hari Ini",
  "7d": "7 Hari",
  "30d": "30 Hari",
  "90d": "90 Hari",
  custom: "Julat Tersuai",
};

interface AdminAnalyticsFilterBarProps {
  filters: AdminAnalyticsSharedFilters;
  availablePlacements: string[];
  availableCampaigns: string[];
}

/**
 * A plain GET form — submitting navigates to `/admin/analytics?...`, built
 * entirely by the browser, no client JavaScript. Has no hidden page fields
 * for ANY of the three independently-paginated sections below, so changing
 * any shared filter here resets every section back to its own page 1 — the
 * task's own "reset pagination to page 1 when the date-range filter
 * changes" rule, satisfied for free by simply never re-submitting a stale
 * `*Page` value.
 *
 * Placement/campaign options are built ONLY from `availablePlacements`/
 * `availableCampaigns` — real values seen in the current range, never a
 * hardcoded list (this task's own explicit rule).
 */
export function AdminAnalyticsFilterBar({ filters, availablePlacements, availableCampaigns }: AdminAnalyticsFilterBarProps) {
  return (
    <form
      method="get"
      action="/admin/analytics"
      className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-surface p-4 sm:grid-cols-3 lg:grid-cols-6 lg:items-end"
    >
      <div>
        <label htmlFor="analytics-range" className="mb-1 block text-xs font-medium text-ink-500">
          Julat Masa
        </label>
        <select
          id="analytics-range"
          name="range"
          defaultValue={filters.range.preset}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ANALYTICS_RANGE_PRESETS.map((preset) => (
            <option key={preset} value={preset}>
              {RANGE_LABELS[preset]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="analytics-from" className="mb-1 block text-xs font-medium text-ink-500">
          Dari (tersuai)
        </label>
        <input
          id="analytics-from"
          name="from"
          type="date"
          defaultValue={filters.range.customFrom ?? ""}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        />
      </div>

      <div>
        <label htmlFor="analytics-to" className="mb-1 block text-xs font-medium text-ink-500">
          Hingga (tersuai)
        </label>
        <input
          id="analytics-to"
          name="to"
          type="date"
          defaultValue={filters.range.customTo ?? ""}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        />
      </div>

      <div>
        <label htmlFor="analytics-marketplace" className="mb-1 block text-xs font-medium text-ink-500">
          Marketplace
        </label>
        <select
          id="analytics-marketplace"
          name="marketplace"
          defaultValue={filters.marketplaceSlug ?? ""}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          <option value="">Semua Marketplace</option>
          {realMarketplaces.map((marketplace) => (
            <option key={marketplace.id} value={marketplace.id}>
              {marketplace.label}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="analytics-placement" className="mb-1 block text-xs font-medium text-ink-500">
          Placement
        </label>
        <select
          id="analytics-placement"
          name="placement"
          defaultValue={filters.placement ?? ""}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          <option value="">Semua Placement</option>
          <option value={UNATTRIBUTED_FILTER_VALUE}>Tidak Diatribusi</option>
          {availablePlacements.map((placement) => (
            <option key={placement} value={placement}>
              {placement}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="analytics-campaign" className="mb-1 block text-xs font-medium text-ink-500">
          Kempen
        </label>
        <select
          id="analytics-campaign"
          name="campaign"
          defaultValue={filters.campaign ?? ""}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          <option value="">Semua Kempen</option>
          <option value={UNATTRIBUTED_FILTER_VALUE}>Tidak Diatribusi</option>
          {availableCampaigns.map((campaign) => (
            <option key={campaign} value={campaign}>
              {campaign}
            </option>
          ))}
        </select>
      </div>

      <div className="col-span-2 flex items-center gap-3 sm:col-span-3 lg:col-span-6">
        <button
          type="submit"
          className="inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white hover:bg-brand-600"
        >
          Guna Filter
        </button>
        <Link href="/admin/analytics" className="text-sm font-semibold text-ink-500 hover:text-ink-900">
          Kosongkan Filter
        </Link>
      </div>
    </form>
  );
}
