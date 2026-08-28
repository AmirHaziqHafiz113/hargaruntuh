import Link from "next/link";

import { realMarketplaces } from "@/config/marketplaces";
import {
  ADMIN_DEAL_MANAGEMENT_FILTERS,
  ADMIN_DEAL_SORT_MODES,
  ADMIN_DEAL_STATUS_FILTERS,
  ADMIN_DEALS_PAGE_SIZE_OPTIONS,
  type AdminDealFilters,
  type AdminDealManagementFilter,
  type AdminDealSort,
  type AdminDealStatusFilter,
} from "@/lib/admin/deals/types";

const STATUS_LABELS: Record<AdminDealStatusFilter, string> = {
  all: "Semua Status",
  active: "Aktif",
  candidate: "Calon",
  expired: "Tamat Tempoh",
  rejected: "Ditolak",
  hidden: "Disembunyikan",
};

const MANAGEMENT_LABELS: Record<AdminDealManagementFilter, string> = {
  all: "Semua Sumber",
  automated: "Automatik",
  manual: "Manual",
};

const SORT_LABELS: Record<AdminDealSort, string> = {
  newest: "Terbaru",
  score: "Skor Tertinggi",
  "biggest-drop": "Potongan Terbesar",
  "lowest-price": "Harga Terendah",
  "highest-price": "Harga Tertinggi",
};

interface AdminDealFilterFormProps {
  filters: AdminDealFilters;
}

/**
 * A plain GET form — submitting navigates to `/admin/deals?...`, built
 * entirely by the browser. No client JavaScript, no hidden `page` field (so
 * every submit resets to page 1), same philosophy as the public filter
 * forms (src/components/deals/DealFilterForm.tsx).
 */
export function AdminDealFilterForm({ filters }: AdminDealFilterFormProps) {
  return (
    <form
      method="get"
      action="/admin/deals"
      className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-surface p-4 sm:grid-cols-3 lg:grid-cols-6 lg:items-end"
    >
      <div className="col-span-2 sm:col-span-1">
        <label htmlFor="admin-deals-q" className="mb-1 block text-xs font-medium text-ink-500">
          Cari
        </label>
        <input
          id="admin-deals-q"
          name="q"
          type="search"
          defaultValue={filters.query}
          placeholder="Tajuk, produk, jenama, peniaga…"
          className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
        />
      </div>

      <div>
        <label htmlFor="admin-deals-status" className="mb-1 block text-xs font-medium text-ink-500">
          Status
        </label>
        <select
          id="admin-deals-status"
          name="status"
          defaultValue={filters.status}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_DEAL_STATUS_FILTERS.map((value) => (
            <option key={value} value={value}>
              {STATUS_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-deals-management" className="mb-1 block text-xs font-medium text-ink-500">
          Sumber
        </label>
        <select
          id="admin-deals-management"
          name="management"
          defaultValue={filters.management}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_DEAL_MANAGEMENT_FILTERS.map((value) => (
            <option key={value} value={value}>
              {MANAGEMENT_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-deals-marketplace" className="mb-1 block text-xs font-medium text-ink-500">
          Marketplace
        </label>
        <select
          id="admin-deals-marketplace"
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
        <label htmlFor="admin-deals-min-score" className="mb-1 block text-xs font-medium text-ink-500">
          Skor Min.
        </label>
        <input
          id="admin-deals-min-score"
          name="minScore"
          type="number"
          inputMode="numeric"
          min={0}
          max={100}
          placeholder="0"
          defaultValue={filters.minScore ?? ""}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        />
      </div>

      <div>
        <label htmlFor="admin-deals-sort" className="mb-1 block text-xs font-medium text-ink-500">
          Susun Ikut
        </label>
        <select
          id="admin-deals-sort"
          name="sort"
          defaultValue={filters.sort}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_DEAL_SORT_MODES.map((value) => (
            <option key={value} value={value}>
              {SORT_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-deals-page-size" className="mb-1 block text-xs font-medium text-ink-500">
          Saiz Halaman
        </label>
        <select
          id="admin-deals-page-size"
          name="pageSize"
          defaultValue={filters.pageSize}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_DEALS_PAGE_SIZE_OPTIONS.map((size) => (
            <option key={size} value={size}>
              {size} / halaman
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
        <Link
          href="/admin/deals"
          className="text-sm font-semibold text-ink-500 hover:text-ink-900"
        >
          Kosongkan Filter
        </Link>
      </div>
    </form>
  );
}
