import Link from "next/link";

import { realMarketplaces } from "@/config/marketplaces";
import {
  ADMIN_LISTING_ACTIVE_FILTERS,
  ADMIN_LISTING_DEAL_FILTERS,
  ADMIN_LISTING_SORT_MODES,
  ADMIN_LISTINGS_PAGE_SIZE_OPTIONS,
  ADMIN_PRICE_HEALTH_FILTERS,
  type AdminListingActiveFilter,
  type AdminListingDealFilter,
  type AdminListingFilters,
  type AdminListingSort,
  type AdminPriceHealthFilter,
} from "@/lib/admin/catalog/types";

const ACTIVE_LABELS: Record<AdminListingActiveFilter, string> = {
  all: "All",
  active: "Active",
  inactive: "Inactive",
};

const DEAL_LABELS: Record<AdminListingDealFilter, string> = {
  all: "All",
  active: "Has Active Deal",
  none: "No Active Deal",
};

const PRICE_HEALTH_LABELS: Record<AdminPriceHealthFilter, string> = {
  all: "All",
  "has-history": "Has Price History",
  "no-history": "No Price History",
  stale: "Stale Observations",
};

const SORT_LABELS: Record<AdminListingSort, string> = {
  newest: "Newest Tracked",
  oldest: "Oldest Tracked",
  "lowest-price": "Lowest Price",
  "highest-price": "Highest Price",
  "most-reviewed": "Most Reviewed",
  "recently-observed": "Recently Observed",
  "stale-first": "Stalest First",
};

interface AdminListingFilterFormProps {
  filters: AdminListingFilters;
}

/** A plain GET form — no client JavaScript, no hidden `page` field. */
export function AdminListingFilterForm({ filters }: AdminListingFilterFormProps) {
  return (
    <form
      method="get"
      action="/admin/listings"
      className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-surface p-4 sm:grid-cols-3 lg:grid-cols-7 lg:items-end"
    >
      <div className="col-span-2 sm:col-span-1">
        <label htmlFor="admin-listings-q" className="mb-1 block text-xs font-medium text-ink-500">
          Search
        </label>
        <input
          id="admin-listings-q"
          name="q"
          type="search"
          defaultValue={filters.query}
          placeholder="Title, product, brand…"
          className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
        />
      </div>

      <div>
        <label htmlFor="admin-listings-marketplace" className="mb-1 block text-xs font-medium text-ink-500">
          Marketplace
        </label>
        <select
          id="admin-listings-marketplace"
          name="marketplace"
          defaultValue={filters.marketplaceSlug ?? ""}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          <option value="">All Marketplaces</option>
          {realMarketplaces.map((marketplace) => (
            <option key={marketplace.id} value={marketplace.id}>
              {marketplace.label}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-listings-merchant" className="mb-1 block text-xs font-medium text-ink-500">
          Merchant
        </label>
        <input
          id="admin-listings-merchant"
          name="merchant"
          type="text"
          defaultValue={filters.merchantQuery ?? ""}
          placeholder="Merchant name…"
          className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
        />
      </div>

      <div>
        <label htmlFor="admin-listings-active" className="mb-1 block text-xs font-medium text-ink-500">
          Status
        </label>
        <select
          id="admin-listings-active"
          name="active"
          defaultValue={filters.active}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_LISTING_ACTIVE_FILTERS.map((value) => (
            <option key={value} value={value}>
              {ACTIVE_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-listings-deal" className="mb-1 block text-xs font-medium text-ink-500">
          Deal
        </label>
        <select
          id="admin-listings-deal"
          name="deal"
          defaultValue={filters.deal}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_LISTING_DEAL_FILTERS.map((value) => (
            <option key={value} value={value}>
              {DEAL_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-listings-price-health" className="mb-1 block text-xs font-medium text-ink-500">
          Price Health
        </label>
        <select
          id="admin-listings-price-health"
          name="priceHealth"
          defaultValue={filters.priceHealth}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_PRICE_HEALTH_FILTERS.map((value) => (
            <option key={value} value={value}>
              {PRICE_HEALTH_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-listings-sort" className="mb-1 block text-xs font-medium text-ink-500">
          Sort By
        </label>
        <select
          id="admin-listings-sort"
          name="sort"
          defaultValue={filters.sort}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_LISTING_SORT_MODES.map((value) => (
            <option key={value} value={value}>
              {SORT_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-listings-page-size" className="mb-1 block text-xs font-medium text-ink-500">
          Page Size
        </label>
        <select
          id="admin-listings-page-size"
          name="pageSize"
          defaultValue={filters.pageSize}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_LISTINGS_PAGE_SIZE_OPTIONS.map((size) => (
            <option key={size} value={size}>
              {size} / page
            </option>
          ))}
        </select>
      </div>

      <div className="col-span-2 flex items-center gap-3 sm:col-span-3 lg:col-span-7">
        <button
          type="submit"
          className="inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white hover:bg-brand-600"
        >
          Apply Filters
        </button>
        <Link href="/admin/listings" className="text-sm font-semibold text-ink-500 hover:text-ink-900">
          Clear Filters
        </Link>
      </div>
    </form>
  );
}
