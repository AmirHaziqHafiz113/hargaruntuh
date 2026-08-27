import type { Dictionary } from "@/i18n/get-dictionary";
import { PRODUCT_SEARCH_SORT_MODES, type ProductSearchSort } from "@/lib/products/types";

function buildSortLabels(dictionary: Dictionary): Record<ProductSearchSort, string> {
  return {
    relevance: dictionary.search.sortRelevance,
    "lowest-price": dictionary.search.sortLowestPrice,
    "highest-price": dictionary.search.sortHighestPrice,
    newest: dictionary.search.sortNewest,
  };
}

interface ProductSearchFormProps {
  /** The currently active (already-normalized) query, so the input reflects what was actually searched on reload. */
  query: string;
  sort: ProductSearchSort;
  dictionary: Dictionary;
}

/**
 * A plain GET form: submitting it navigates to `/search?q=...&sort=...`,
 * built entirely by the browser. No client JavaScript, no controlled
 * inputs — the URL is the only state. There is no hidden `page` field, so
 * submitting always resets to page 1, same as LandingSortForm
 * (src/components/deals/LandingSortForm.tsx).
 */
export function ProductSearchForm({ query, sort, dictionary }: ProductSearchFormProps) {
  const sortLabels = buildSortLabels(dictionary);

  return (
    <form
      method="get"
      action="/search"
      role="search"
      className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-surface p-4"
    >
      <div className="min-w-0 flex-1 basis-60">
        <label htmlFor="search-page-q" className="mb-1 block text-xs font-medium text-ink-500">
          {dictionary.search.inputLabel}
        </label>
        <input
          id="search-page-q"
          name="q"
          type="search"
          defaultValue={query}
          placeholder={dictionary.search.inputPlaceholder}
          className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900 placeholder:text-ink-400"
        />
      </div>

      <div>
        <label htmlFor="search-page-sort" className="mb-1 block text-xs font-medium text-ink-500">
          {dictionary.common.sortBy}
        </label>
        <select
          id="search-page-sort"
          name="sort"
          defaultValue={sort}
          className="h-10 min-w-40 rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {PRODUCT_SEARCH_SORT_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {sortLabels[mode]}
            </option>
          ))}
        </select>
      </div>

      <button
        type="submit"
        className="inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white hover:bg-brand-600"
      >
        {dictionary.search.submit}
      </button>
    </form>
  );
}
