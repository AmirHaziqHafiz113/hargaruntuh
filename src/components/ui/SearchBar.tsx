import { cn } from "@/lib/utils";

interface SearchBarProps {
  id: string;
  className?: string;
  placeholder: string;
  /** sr-only label for the input — already localized by the caller (dictionary.common.searchLabel). */
  searchLabel: string;
}

/**
 * The site-wide search field (rendered twice by SiteHeader: desktop and
 * mobile). A plain GET form to /search — no client JavaScript, submitting
 * "gaming monitor" navigates to /search?q=gaming+monitor. `name="q"` is the
 * field src/lib/products/search-filters.ts reads.
 */
export function SearchBar({ id, className, placeholder, searchLabel }: SearchBarProps) {
  return (
    <form role="search" method="get" action="/search" className={cn("relative", className)}>
      <label htmlFor={id} className="sr-only">
        {searchLabel}
      </label>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        className="pointer-events-none absolute top-1/2 left-3 h-4.5 w-4.5 -translate-y-1/2 text-ink-400"
        aria-hidden="true"
      >
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.2-3.2" />
      </svg>
      <input
        id={id}
        name="q"
        type="search"
        autoComplete="off"
        placeholder={placeholder}
        className="h-11 w-full rounded-lg border border-line bg-surface pr-4 pl-10 text-sm text-ink-900 placeholder:text-ink-400 focus:border-brand-500"
      />
    </form>
  );
}
