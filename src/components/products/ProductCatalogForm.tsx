import Link from "next/link";

import { categories } from "@/config/categories";
import { realMarketplaces } from "@/config/marketplaces";
import {
  PRODUCT_CATALOG_SORT_MODES,
  PRODUCT_DEAL_FILTER_MODES,
  type ProductCatalogFilters,
  type ProductCatalogSort,
  type ProductDealFilter,
} from "@/lib/products/types";

const SORT_LABELS: Record<ProductCatalogSort, string> = {
  newest: "Terbaru",
  name: "Nama A-Z",
  "lowest-price": "Harga Terendah",
  "highest-price": "Harga Tertinggi",
  "best-deal": "Deal Terbaik",
};

const DEAL_FILTER_LABELS: Record<ProductDealFilter, string> = {
  all: "Semua Produk",
  active: "Ada Deal Aktif",
  none: "Tiada Deal Aktif",
};

interface ProductCatalogFormProps {
  /** The currently active filters, so the form reflects what's actually applied on reload. */
  filters: ProductCatalogFilters;
}

/**
 * A plain GET form: submitting it navigates to `/products?...`, built
 * entirely by the browser from the field names below. No client JavaScript,
 * no controlled inputs — the URL is the only state, and there is no hidden
 * `page` field, so submitting always resets to page 1 (same as
 * DealFilterForm / LandingSortForm).
 */
export function ProductCatalogForm({ filters }: ProductCatalogFormProps) {
  return (
    <form
      method="get"
      action="/products"
      className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-surface p-4 sm:grid-cols-4 lg:items-end lg:gap-4"
    >
      <div>
        <label htmlFor="catalog-category" className="mb-1 block text-xs font-medium text-ink-500">
          Kategori
        </label>
        <select
          id="catalog-category"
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
        <label htmlFor="catalog-marketplace" className="mb-1 block text-xs font-medium text-ink-500">
          Marketplace
        </label>
        <select
          id="catalog-marketplace"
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
        <label htmlFor="catalog-deal" className="mb-1 block text-xs font-medium text-ink-500">
          Status Deal
        </label>
        <select
          id="catalog-deal"
          name="deal"
          defaultValue={filters.dealFilter}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {PRODUCT_DEAL_FILTER_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {DEAL_FILTER_LABELS[mode]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="catalog-sort" className="mb-1 block text-xs font-medium text-ink-500">
          Susun Ikut
        </label>
        <select
          id="catalog-sort"
          name="sort"
          defaultValue={filters.sort}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {PRODUCT_CATALOG_SORT_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {SORT_LABELS[mode]}
            </option>
          ))}
        </select>
      </div>

      <div className="col-span-2 flex items-center gap-3 sm:col-span-4">
        <button
          type="submit"
          className="inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white hover:bg-brand-600"
        >
          Guna Filter
        </button>
        <Link
          href="/products"
          className="text-sm font-semibold text-ink-500 hover:text-ink-900"
        >
          Kosongkan Filter
        </Link>
      </div>
    </form>
  );
}
