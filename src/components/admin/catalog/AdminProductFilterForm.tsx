import Link from "next/link";

import { categories } from "@/config/categories";
import { realMarketplaces } from "@/config/marketplaces";
import {
  ADMIN_PRODUCT_AVAILABILITY_FILTERS,
  ADMIN_PRODUCT_DEAL_FILTERS,
  ADMIN_PRODUCT_SORT_MODES,
  ADMIN_PRODUCTS_PAGE_SIZE_OPTIONS,
  type AdminProductAvailabilityFilter,
  type AdminProductDealFilter,
  type AdminProductFilters,
  type AdminProductSort,
} from "@/lib/admin/catalog/types";

const DEAL_LABELS: Record<AdminProductDealFilter, string> = {
  all: "Semua Produk",
  active: "Ada Deal Aktif",
  none: "Tiada Deal Aktif",
};

const AVAILABILITY_LABELS: Record<AdminProductAvailabilityFilter, string> = {
  all: "Semua",
  "active-listings": "Ada Penyenaraian Aktif",
  "no-active-listings": "Tiada Penyenaraian Aktif",
};

const SORT_LABELS: Record<AdminProductSort, string> = {
  newest: "Terbaru",
  name: "Nama A-Z",
  "most-listings": "Paling Banyak Penyenaraian",
  "lowest-price": "Harga Terendah",
  "highest-price": "Harga Tertinggi",
  "best-deal": "Deal Terbaik",
};

interface AdminProductFilterFormProps {
  filters: AdminProductFilters;
}

/** A plain GET form — no client JavaScript, no hidden `page` field (submitting always resets to page 1). */
export function AdminProductFilterForm({ filters }: AdminProductFilterFormProps) {
  return (
    <form
      method="get"
      action="/admin/products"
      className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-surface p-4 sm:grid-cols-3 lg:grid-cols-6 lg:items-end"
    >
      <div className="col-span-2 sm:col-span-1">
        <label htmlFor="admin-products-q" className="mb-1 block text-xs font-medium text-ink-500">
          Cari
        </label>
        <input
          id="admin-products-q"
          name="q"
          type="search"
          defaultValue={filters.query}
          placeholder="Nama, jenama, tajuk, peniaga…"
          className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
        />
      </div>

      <div>
        <label htmlFor="admin-products-category" className="mb-1 block text-xs font-medium text-ink-500">
          Kategori
        </label>
        <select
          id="admin-products-category"
          name="category"
          defaultValue={filters.categorySlug ?? ""}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          <option value="">Semua Kategori</option>
          {categories.map((category) => (
            <option key={category.slug} value={category.slug}>
              {category.name}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-products-marketplace" className="mb-1 block text-xs font-medium text-ink-500">
          Marketplace
        </label>
        <select
          id="admin-products-marketplace"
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
        <label htmlFor="admin-products-deal" className="mb-1 block text-xs font-medium text-ink-500">
          Deal
        </label>
        <select
          id="admin-products-deal"
          name="deal"
          defaultValue={filters.deal}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_PRODUCT_DEAL_FILTERS.map((value) => (
            <option key={value} value={value}>
              {DEAL_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-products-availability" className="mb-1 block text-xs font-medium text-ink-500">
          Ketersediaan
        </label>
        <select
          id="admin-products-availability"
          name="availability"
          defaultValue={filters.availability}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_PRODUCT_AVAILABILITY_FILTERS.map((value) => (
            <option key={value} value={value}>
              {AVAILABILITY_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-products-sort" className="mb-1 block text-xs font-medium text-ink-500">
          Susun Ikut
        </label>
        <select
          id="admin-products-sort"
          name="sort"
          defaultValue={filters.sort}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_PRODUCT_SORT_MODES.map((value) => (
            <option key={value} value={value}>
              {SORT_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="admin-products-page-size" className="mb-1 block text-xs font-medium text-ink-500">
          Saiz Halaman
        </label>
        <select
          id="admin-products-page-size"
          name="pageSize"
          defaultValue={filters.pageSize}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {ADMIN_PRODUCTS_PAGE_SIZE_OPTIONS.map((size) => (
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
        <Link href="/admin/products" className="text-sm font-semibold text-ink-500 hover:text-ink-900">
          Kosongkan Filter
        </Link>
      </div>
    </form>
  );
}
