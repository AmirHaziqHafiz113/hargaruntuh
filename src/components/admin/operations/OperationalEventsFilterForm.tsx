import Link from "next/link";

import {
  ADMIN_OPERATIONAL_ACK_FILTERS,
  ADMIN_OPERATIONAL_EVENT_TYPE_FILTERS,
  ADMIN_OPERATIONAL_PAGE_SIZE_OPTIONS,
  ADMIN_OPERATIONAL_SEVERITY_FILTERS,
  ADMIN_OPERATIONAL_SORT_MODES,
  ADMIN_OPERATIONAL_TIME_RANGE_FILTERS,
  type AdminOperationalAckFilter,
  type AdminOperationalEventFilters,
  type AdminOperationalSeverityFilter,
  type AdminOperationalSort,
  type AdminOperationalTimeRangeFilter,
} from "@/lib/admin/operations/types";
import { EVENT_TYPE_LABELS } from "@/lib/admin/operations/status-display";

const SEVERITY_LABELS: Record<AdminOperationalSeverityFilter, string> = {
  all: "Semua Keterukan",
  info: "Info",
  warning: "Amaran",
  error: "Ralat",
  critical: "Kritikal",
};

const ACK_LABELS: Record<AdminOperationalAckFilter, string> = {
  all: "Semua",
  unacknowledged: "Belum Diakui",
  acknowledged: "Telah Diakui",
};

const TIME_RANGE_LABELS: Record<AdminOperationalTimeRangeFilter, string> = {
  all: "Sepanjang Masa",
  "24h": "24 Jam Lepas",
  "7d": "7 Hari Lepas",
  "30d": "30 Hari Lepas",
};

const SORT_LABELS: Record<AdminOperationalSort, string> = {
  newest: "Terbaru",
  oldest: "Terlama",
  severity: "Keterukan",
};

interface OperationalEventsFilterFormProps {
  filters: AdminOperationalEventFilters;
  /** Real data_sources for the dropdown — fetched once by the page from the same source-health query already backing Section B, not re-queried here. */
  sources: Array<{ id: string; name: string }>;
}

/** A plain GET form — no client JavaScript, no hidden `page` field. Same shape as AdminImportFilterForm. */
export function OperationalEventsFilterForm({ filters, sources }: OperationalEventsFilterFormProps) {
  return (
    <form
      method="get"
      action="/admin/operations"
      className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-surface p-4 sm:grid-cols-3 lg:grid-cols-7 lg:items-end"
    >
      <div className="col-span-2 sm:col-span-1">
        <label htmlFor="admin-ops-q" className="mb-1 block text-xs font-medium text-ink-500">
          Cari
        </label>
        <input
          id="admin-ops-q"
          name="q"
          type="search"
          defaultValue={filters.query}
          placeholder="Ringkasan, nama sumber…"
          className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
        />
      </div>

      <div>
        <label htmlFor="admin-ops-severity" className="mb-1 block text-xs font-medium text-ink-500">
          Keterukan
        </label>
        <select
          id="admin-ops-severity"
          name="severity"
          defaultValue={filters.severity}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_OPERATIONAL_SEVERITY_FILTERS.map((value) => (
            <option key={value} value={value}>
              {SEVERITY_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-ops-event-type" className="mb-1 block text-xs font-medium text-ink-500">
          Jenis Peristiwa
        </label>
        <select
          id="admin-ops-event-type"
          name="eventType"
          defaultValue={filters.eventType}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_OPERATIONAL_EVENT_TYPE_FILTERS.map((value) => (
            <option key={value} value={value}>
              {value === "all" ? "Semua Jenis" : EVENT_TYPE_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-ops-source" className="mb-1 block text-xs font-medium text-ink-500">
          Sumber
        </label>
        <select
          id="admin-ops-source"
          name="sourceId"
          defaultValue={filters.sourceId ?? ""}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          <option value="">Semua Sumber</option>
          {sources.map((source) => (
            <option key={source.id} value={source.id}>
              {source.name}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-ops-acknowledged" className="mb-1 block text-xs font-medium text-ink-500">
          Pengakuan
        </label>
        <select
          id="admin-ops-acknowledged"
          name="acknowledged"
          defaultValue={filters.acknowledged}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_OPERATIONAL_ACK_FILTERS.map((value) => (
            <option key={value} value={value}>
              {ACK_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-ops-time-range" className="mb-1 block text-xs font-medium text-ink-500">
          Tempoh
        </label>
        <select
          id="admin-ops-time-range"
          name="timeRange"
          defaultValue={filters.timeRange}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_OPERATIONAL_TIME_RANGE_FILTERS.map((value) => (
            <option key={value} value={value}>
              {TIME_RANGE_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-ops-sort" className="mb-1 block text-xs font-medium text-ink-500">
          Susun Ikut
        </label>
        <select
          id="admin-ops-sort"
          name="sort"
          defaultValue={filters.sort}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_OPERATIONAL_SORT_MODES.map((value) => (
            <option key={value} value={value}>
              {SORT_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-ops-page-size" className="mb-1 block text-xs font-medium text-ink-500">
          Saiz Halaman
        </label>
        <select
          id="admin-ops-page-size"
          name="pageSize"
          defaultValue={filters.pageSize}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_OPERATIONAL_PAGE_SIZE_OPTIONS.map((size) => (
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
        <Link href="/admin/operations" className="text-sm font-semibold text-ink-500 hover:text-ink-900">
          Kosongkan
        </Link>
      </div>
    </form>
  );
}
