import Link from "next/link";

import { buildDealsPageHref, type RawSearchParams } from "@/lib/deals/filters";

interface DealPaginationProps {
  page: number;
  totalPages: number;
  /** The raw searchParams object, so every active filter/sort survives a page change. */
  searchParams: RawSearchParams;
  /** Defaults to /deals; /category/[slug] and /marketplace/[slug] pass their own route path. */
  basePath?: string;
  /**
   * Already-localized labels. All three default to this component's
   * original Malay copy — /admin/* reuses this component unlocalized and
   * relies on those defaults; every public page passes its own dictionary
   * values explicitly instead.
   */
  previousLabel?: string;
  nextLabel?: string;
  pageOfLabel?: string;
}

const linkClass =
  "inline-flex h-11 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600";
const disabledClass =
  "inline-flex h-11 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-300";

/** Previous/Next, preserving every other active query parameter. Omits itself entirely when there is only one page. */
export function DealPagination({
  page,
  totalPages,
  searchParams,
  basePath = "/deals",
  previousLabel = "Sebelum",
  nextLabel = "Seterusnya",
  pageOfLabel = `Halaman ${page} daripada ${totalPages}`,
}: DealPaginationProps) {
  if (totalPages <= 1) {
    return null;
  }

  const hasPrevious = page > 1;
  const hasNext = page < totalPages;

  return (
    <nav aria-label={pageOfLabel} className="mt-8 flex items-center justify-center gap-4">
      {hasPrevious ? (
        <Link
          href={buildDealsPageHref(searchParams, page - 1, basePath)}
          className={linkClass}
        >
          {previousLabel}
        </Link>
      ) : (
        <span className={disabledClass} aria-disabled="true">
          {previousLabel}
        </span>
      )}

      <span className="text-sm text-ink-500 tabular-nums">{pageOfLabel}</span>

      {hasNext ? (
        <Link
          href={buildDealsPageHref(searchParams, page + 1, basePath)}
          className={linkClass}
        >
          {nextLabel}
        </Link>
      ) : (
        <span className={disabledClass} aria-disabled="true">
          {nextLabel}
        </span>
      )}
    </nav>
  );
}
