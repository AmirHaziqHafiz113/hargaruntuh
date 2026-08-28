import Link from "next/link";

import { realMarketplaces } from "@/config/marketplaces";
import {
  ADMIN_IMPORT_PERIOD_FILTERS,
  ADMIN_IMPORT_SORT_MODES,
  ADMIN_IMPORT_STATUS_FILTERS,
  ADMIN_IMPORTS_PAGE_SIZE_OPTIONS,
  type AdminImportFilters,
  type AdminImportPeriodFilter,
  type AdminImportSort,
  type AdminImportStatusFilter,
} from "@/lib/admin/imports/types";

const STATUS_LABELS: Record<AdminImportStatusFilter, string> = {
  all: "Semua Status",
  queued: "Dalam Giliran",
  running: "Sedang Berjalan",
  succeeded: "Berjaya",
  failed: "Gagal",
  cancelled: "Dibatalkan",
};

const PERIOD_LABELS: Record<AdminImportPeriodFilter, string> = {
  all: "Sepanjang Masa",
  "24h": "24 Jam Lepas",
  "7d": "7 Hari Lepas",
  "30d": "30 Hari Lepas",
};

const SORT_LABELS: Record<AdminImportSort, string> = {
  newest: "Terbaru",
  oldest: "Terlama",
  "most-rejected": "Paling Banyak Ditolak",
  "most-errors": "Paling Banyak Ralat",
  longest: "Tempoh Terpanjang",
};

interface AdminImportFilterFormProps {
  filters: AdminImportFilters;
  /** Real data_sources for the dropdown — fetched once by the page from the same query already backing the sources list, not re-queried here. */
  sources: Array<{ slug: string; name: string }>;
}

/** A plain GET form — no client JavaScript, no hidden `page` field. */
export function AdminImportFilterForm({ filters, sources }: AdminImportFilterFormProps) {
  return (
    <form
      method="get"
      action="/admin/imports"
      className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-surface p-4 sm:grid-cols-3 lg:grid-cols-7 lg:items-end"
    >
      <div className="col-span-2 sm:col-span-1">
        <label htmlFor="admin-imports-q" className="mb-1 block text-xs font-medium text-ink-500">
          Cari
        </label>
        <input
          id="admin-imports-q"
          name="q"
          type="search"
          defaultValue={filters.query}
          placeholder="ID larian, nama/slug sumber…"
          className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
        />
      </div>

      <div>
        <label htmlFor="admin-imports-source" className="mb-1 block text-xs font-medium text-ink-500">
          Sumber
        </label>
        <select
          id="admin-imports-source"
          name="source"
          defaultValue={filters.sourceSlug ?? ""}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          <option value="">Semua Sumber</option>
          {sources.map((source) => (
            <option key={source.slug} value={source.slug}>
              {source.name}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-imports-status" className="mb-1 block text-xs font-medium text-ink-500">
          Status
        </label>
        <select
          id="admin-imports-status"
          name="status"
          defaultValue={filters.status}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_IMPORT_STATUS_FILTERS.map((value) => (
            <option key={value} value={value}>
              {STATUS_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-imports-marketplace" className="mb-1 block text-xs font-medium text-ink-500">
          Marketplace
        </label>
        <select
          id="admin-imports-marketplace"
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
        <label htmlFor="admin-imports-period" className="mb-1 block text-xs font-medium text-ink-500">
          Tempoh
        </label>
        <select
          id="admin-imports-period"
          name="period"
          defaultValue={filters.period}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_IMPORT_PERIOD_FILTERS.map((value) => (
            <option key={value} value={value}>
              {PERIOD_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-imports-sort" className="mb-1 block text-xs font-medium text-ink-500">
          Susun Ikut
        </label>
        <select
          id="admin-imports-sort"
          name="sort"
          defaultValue={filters.sort}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_IMPORT_SORT_MODES.map((value) => (
            <option key={value} value={value}>
              {SORT_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-imports-page-size" className="mb-1 block text-xs font-medium text-ink-500">
          Saiz Halaman
        </label>
        <select
          id="admin-imports-page-size"
          name="pageSize"
          defaultValue={filters.pageSize}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_IMPORTS_PAGE_SIZE_OPTIONS.map((size) => (
            <option key={size} value={size}>
              {size} / halaman
            </option>
          ))}
        </select>
      </div>

      <div className="col-span-2 flex items-center gap-3 sm:col-span-3 lg:col-span-7">
        <button
          type="submit"
          className="inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white hover:bg-brand-600"
        >
          Guna Filter
        </button>
        <Link href="/admin/imports" className="text-sm font-semibold text-ink-500 hover:text-ink-900">
          Kosongkan
        </Link>
      </div>
    </form>
  );
}
