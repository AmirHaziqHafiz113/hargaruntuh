import { DEAL_SORT_MODES } from "@/lib/deals/types";
import type { PublicDealFilters } from "@/lib/deals/types";
import { categories } from "@/config/categories";
import { realMarketplaces } from "@/config/marketplaces";

/** Shared with LandingSortForm so /category/[slug] and /marketplace/[slug] use identical sort labels. */
export const SORT_LABELS: Record<PublicDealFilters["sort"], string> = {
  trending: "Trending",
  "biggest-drop": "Potongan Terbesar",
  "lowest-price": "Harga Terendah",
  "highest-price": "Harga Tertinggi",
  newest: "Terbaru",
};

interface DealFilterFormProps {
  /** The currently active filters, so the form reflects what's actually applied on reload. */
  filters: PublicDealFilters;
}

/**
 * A plain GET form: submitting it navigates to `/deals?...`, built entirely
 * by the browser from the field names below. No client JavaScript, no
 * controlled inputs — the URL is the only state.
 */
export function DealFilterForm({ filters }: DealFilterFormProps) {
  return (
    <form
      method="get"
      action="/deals"
      className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-surface p-4 sm:grid-cols-3 lg:grid-cols-6 lg:items-end lg:gap-4"
    >
      <div className="col-span-2 sm:col-span-1">
        <label htmlFor="filter-marketplace" className="mb-1 block text-xs font-medium text-ink-500">
          Marketplace
        </label>
        <select
          id="filter-marketplace"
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

      <div className="col-span-2 sm:col-span-1">
        <label htmlFor="filter-category" className="mb-1 block text-xs font-medium text-ink-500">
          Kategori
        </label>
        <select
          id="filter-category"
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
        <label htmlFor="filter-min-discount" className="mb-1 block text-xs font-medium text-ink-500">
          Diskaun Min. (%)
        </label>
        <input
          id="filter-min-discount"
          name="minDiscount"
          type="number"
          inputMode="numeric"
          min={0}
          max={100}
          placeholder="0"
          defaultValue={filters.minDiscount ?? ""}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        />
      </div>

      <div>
        <label htmlFor="filter-min-price" className="mb-1 block text-xs font-medium text-ink-500">
          Harga Min. (RM)
        </label>
        <input
          id="filter-min-price"
          name="minPrice"
          type="number"
          inputMode="decimal"
          min={0}
          step="0.01"
          placeholder="0"
          defaultValue={filters.minPrice ?? ""}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        />
      </div>

      <div>
        <label htmlFor="filter-max-price" className="mb-1 block text-xs font-medium text-ink-500">
          Harga Maks. (RM)
        </label>
        <input
          id="filter-max-price"
          name="maxPrice"
          type="number"
          inputMode="decimal"
          min={0}
          step="0.01"
          placeholder="Tiada had"
          defaultValue={filters.maxPrice ?? ""}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        />
      </div>

      <div className="col-span-2 sm:col-span-1">
        <label htmlFor="filter-sort" className="mb-1 block text-xs font-medium text-ink-500">
          Susun Ikut
        </label>
        <select
          id="filter-sort"
          name="sort"
          defaultValue={filters.sort}
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {DEAL_SORT_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {SORT_LABELS[mode]}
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
        <a
          href="/deals"
          className="text-sm font-semibold text-ink-500 hover:text-ink-900"
        >
          Kosongkan Filter
        </a>
      </div>
    </form>
  );
}
