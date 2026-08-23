import { cn } from "@/lib/utils";

interface SearchBarProps {
  id: string;
  className?: string;
  placeholder?: string;
}

/**
 * Presentational search field. Submitting is a no-op until the search route
 * exists — kept as a real form so the markup stays semantic.
 */
export function SearchBar({
  id,
  className,
  placeholder = "Cari produk, jenama atau kedai…",
}: SearchBarProps) {
  return (
    <form role="search" className={cn("relative", className)}>
      <label htmlFor={id} className="sr-only">
        Cari deal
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
