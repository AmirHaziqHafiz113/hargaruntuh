import Link from "next/link";

import { categories } from "@/config/categories";
import type { Dictionary } from "@/i18n/get-dictionary";

/** How many categories to suggest — enough to be useful, not a full re-listing of every category. */
const SUGGESTED_CATEGORY_COUNT = 4;

interface SearchBrowseSuggestionsProps {
  dictionary: Dictionary;
}

/**
 * Shown under /search's empty-query and no-results states — quick links to
 * browse instead of typing a query, per the task's "suggestions to browse
 * deals/categories when empty" requirement. Presentational only: no query,
 * no fabricated counts, just real routes that already exist.
 */
export function SearchBrowseSuggestions({ dictionary }: SearchBrowseSuggestionsProps) {
  const suggestedCategories = categories.slice(0, SUGGESTED_CATEGORY_COUNT);

  return (
    <div className="mt-4">
      <p className="text-xs font-medium text-ink-500">{dictionary.search.suggestionsIntro}</p>
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        <Link
          href="/deals"
          className="inline-flex h-9 items-center rounded-full border border-line px-3 text-sm font-medium text-ink-700 hover:border-brand-300 hover:text-brand-600"
        >
          {dictionary.nav.deals}
        </Link>
        <Link
          href="/products"
          className="inline-flex h-9 items-center rounded-full border border-line px-3 text-sm font-medium text-ink-700 hover:border-brand-300 hover:text-brand-600"
        >
          {dictionary.nav.products}
        </Link>
        {suggestedCategories.map((category) => (
          <Link
            key={category.slug}
            href={`/category/${category.slug}`}
            className="inline-flex h-9 items-center rounded-full border border-line px-3 text-sm font-medium text-ink-700 hover:border-brand-300 hover:text-brand-600"
          >
            {dictionary.categories[category.slug]?.name ?? category.name}
          </Link>
        ))}
      </div>
    </div>
  );
}
