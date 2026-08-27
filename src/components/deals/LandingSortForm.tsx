import { buildSortLabels } from "@/components/deals/DealFilterForm";
import type { Dictionary } from "@/i18n/get-dictionary";
import { DEAL_SORT_MODES, type DealSortMode } from "@/lib/deals/types";

export interface LandingCrossFilter {
  /** Which dimension this landing page does NOT already fix. */
  name: "marketplace" | "category";
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
}

interface LandingSortFormProps {
  /** The route this form submits to, e.g. "/category/gaming". */
  action: string;
  sort: DealSortMode;
  /**
   * The one additional dimension this landing page allows narrowing by —
   * marketplace on a category page, category on a marketplace page. Omitted
   * entirely when cross-filtering isn't wired up for a given page.
   */
  crossFilter?: LandingCrossFilter;
  dictionary: Dictionary;
}

/**
 * The small sort (+ optional cross-filter) control used by /category/[slug]
 * and /marketplace/[slug]. Deliberately not DealFilterForm: that form's
 * marketplace + category selects would be redundant/confusing on a page
 * already scoped to one of those two dimensions.
 *
 * A plain GET form — submitting it fully determines the resulting query
 * string from its own fields, which naturally resets `page` to 1 on every
 * sort/filter change (there is no hidden `page` input).
 */
export function LandingSortForm({ action, sort, crossFilter, dictionary }: LandingSortFormProps) {
  const sortLabels = buildSortLabels(dictionary);

  return (
    <form
      method="get"
      action={action}
      className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-surface p-4"
    >
      {crossFilter ? (
        <div>
          <label
            htmlFor={`landing-filter-${crossFilter.name}`}
            className="mb-1 block text-xs font-medium text-ink-500"
          >
            {crossFilter.label}
          </label>
          <select
            id={`landing-filter-${crossFilter.name}`}
            name={crossFilter.name}
            defaultValue={crossFilter.value}
            className="h-10 min-w-40 rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
          >
            <option value="">{dictionary.common.all}</option>
            {crossFilter.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <div>
        <label htmlFor="landing-filter-sort" className="mb-1 block text-xs font-medium text-ink-500">
          {dictionary.common.sortBy}
        </label>
        <select
          id="landing-filter-sort"
          name="sort"
          defaultValue={sort}
          className="h-10 min-w-40 rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {DEAL_SORT_MODES.map((mode) => (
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
        {dictionary.common.applyFilters}
      </button>
    </form>
  );
}
