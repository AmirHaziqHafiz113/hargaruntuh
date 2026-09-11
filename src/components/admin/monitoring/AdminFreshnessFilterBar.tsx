import Link from "next/link";

import { FRESHNESS_FILTERS, type AdminFreshnessFilters } from "@/lib/admin/monitoring/freshness-types";

const FILTER_LABELS: Record<string, string> = {
  all: "All",
  FRESH: "Fresh",
  STALE: "Stale",
  VERY_STALE: "Very Stale",
  NEVER_CHECKED: "Never Checked",
  MANUAL_REFRESH_REQUIRED: "Manual Refresh Required",
};

interface AdminFreshnessFilterBarProps {
  filters: AdminFreshnessFilters;
  availableMarketplaces: Array<{ slug: string; name: string }>;
}

/** A plain GET form — no client JS, same convention as AdminAnalyticsFilterBar. */
export function AdminFreshnessFilterBar({ filters, availableMarketplaces }: AdminFreshnessFilterBarProps) {
  return (
    <form method="get" action="/admin/monitoring/freshness" className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-surface p-4 sm:grid-cols-4 lg:items-end">
      <div>
        <label htmlFor="freshness-status" className="mb-1 block text-xs font-medium text-ink-500">Freshness</label>
        <select id="freshness-status" name="status" defaultValue={filters.status} className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900">
          {FRESHNESS_FILTERS.map((value) => (
            <option key={value} value={value}>{FILTER_LABELS[value]}</option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="freshness-marketplace" className="mb-1 block text-xs font-medium text-ink-500">Source</label>
        <select id="freshness-marketplace" name="marketplace" defaultValue={filters.marketplaceSlug ?? ""} className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900">
          <option value="">All Sources</option>
          {availableMarketplaces.map((marketplace) => (
            <option key={marketplace.slug} value={marketplace.slug}>{marketplace.name}</option>
          ))}
        </select>
      </div>

      <div className="sm:col-span-2">
        <label htmlFor="freshness-q" className="mb-1 block text-xs font-medium text-ink-500">Search Product</label>
        <input id="freshness-q" name="q" type="text" defaultValue={filters.query} placeholder="Product name…" className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900" />
      </div>

      <div className="col-span-2 flex items-center gap-3 sm:col-span-4">
        <button type="submit" className="inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white hover:bg-brand-600">
          Apply Filters
        </button>
        <Link href="/admin/monitoring/freshness" className="text-sm font-semibold text-ink-500 hover:text-ink-900">
          Clear Filters
        </Link>
      </div>
    </form>
  );
}
