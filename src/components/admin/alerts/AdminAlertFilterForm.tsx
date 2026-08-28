import Link from "next/link";

import { realMarketplaces } from "@/config/marketplaces";
import {
  ADMIN_ALERT_SORT_MODES,
  ADMIN_ALERT_STATUS_FILTERS,
  ADMIN_ALERT_TRIGGER_MODE_FILTERS,
  ADMIN_ALERT_PAGE_SIZE_OPTIONS,
  type AdminAlertFilters,
  type AdminAlertSort,
  type AdminAlertStatusFilter,
  type AdminAlertTriggerModeFilter,
} from "@/lib/admin/alerts/types";

const STATUS_LABELS: Record<AdminAlertStatusFilter, string> = {
  all: "Semua Status",
  pending_confirmation: "Menunggu Pengesahan",
  active: "Aktif",
  triggered: "Telah Dicetuskan",
  paused: "Dijeda",
  unsubscribed: "Berhenti Langgan",
};

const TRIGGER_MODE_LABELS: Record<AdminAlertTriggerModeFilter, string> = {
  all: "Semua Jenis",
  target_price: "Harga Sasaran",
  any_price_drop: "Sebarang Penurunan",
  new_all_time_low: "Harga Terendah Baharu",
};

const SORT_LABELS: Record<AdminAlertSort, string> = {
  newest: "Terbaru",
  oldest: "Terlama",
  "recently-triggered": "Baru Dicetuskan",
  "target-price": "Harga Sasaran",
};

interface AdminAlertFilterFormProps {
  filters: AdminAlertFilters;
}

/** A plain GET form — no client JavaScript, no hidden `page` field (so every submit resets to page 1), same philosophy as every other admin filter form in this codebase. */
export function AdminAlertFilterForm({ filters }: AdminAlertFilterFormProps) {
  return (
    <form
      method="get"
      action="/admin/alerts"
      className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-surface p-4 sm:grid-cols-3 lg:grid-cols-6 lg:items-end"
    >
      <div className="col-span-2 sm:col-span-1">
        <label htmlFor="admin-alerts-q" className="mb-1 block text-xs font-medium text-ink-500">
          Cari
        </label>
        <input
          id="admin-alerts-q"
          name="q"
          type="search"
          defaultValue={filters.query}
          placeholder="Nama produk atau e-mel…"
          className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
        />
      </div>

      <div>
        <label htmlFor="admin-alerts-status" className="mb-1 block text-xs font-medium text-ink-500">
          Status
        </label>
        <select
          id="admin-alerts-status"
          name="status"
          defaultValue={filters.status}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_ALERT_STATUS_FILTERS.map((value) => (
            <option key={value} value={value}>
              {STATUS_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-alerts-trigger-mode" className="mb-1 block text-xs font-medium text-ink-500">
          Jenis Makluman
        </label>
        <select
          id="admin-alerts-trigger-mode"
          name="triggerMode"
          defaultValue={filters.triggerMode}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_ALERT_TRIGGER_MODE_FILTERS.map((value) => (
            <option key={value} value={value}>
              {TRIGGER_MODE_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-alerts-marketplace" className="mb-1 block text-xs font-medium text-ink-500">
          Marketplace
        </label>
        <select
          id="admin-alerts-marketplace"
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
        <label htmlFor="admin-alerts-sort" className="mb-1 block text-xs font-medium text-ink-500">
          Susun Ikut
        </label>
        <select
          id="admin-alerts-sort"
          name="sort"
          defaultValue={filters.sort}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_ALERT_SORT_MODES.map((value) => (
            <option key={value} value={value}>
              {SORT_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-alerts-page-size" className="mb-1 block text-xs font-medium text-ink-500">
          Saiz Halaman
        </label>
        <select
          id="admin-alerts-page-size"
          name="pageSize"
          defaultValue={filters.pageSize}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_ALERT_PAGE_SIZE_OPTIONS.map((size) => (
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
        <Link href="/admin/alerts" className="text-sm font-semibold text-ink-500 hover:text-ink-900">
          Kosongkan Filter
        </Link>
      </div>
    </form>
  );
}
