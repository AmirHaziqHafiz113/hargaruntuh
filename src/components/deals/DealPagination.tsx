import Link from "next/link";

import { buildDealsPageHref, type RawSearchParams } from "@/lib/deals/filters";

interface DealPaginationProps {
  page: number;
  totalPages: number;
  /** The raw searchParams object, so every active filter/sort survives a page change. */
  searchParams: RawSearchParams;
  /** Defaults to /deals; /category/[slug] and /marketplace/[slug] pass their own route path. */
  basePath?: string;
}

const linkClass =
  "inline-flex h-10 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600";
const disabledClass =
  "inline-flex h-10 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-300";

/** Previous/Next, preserving every other active query parameter. Omits itself entirely when there is only one page. */
export function DealPagination({
  page,
  totalPages,
  searchParams,
  basePath = "/deals",
}: DealPaginationProps) {
  if (totalPages <= 1) {
    return null;
  }

  const hasPrevious = page > 1;
  const hasNext = page < totalPages;

  return (
    <nav
      aria-label="Halaman deal"
      className="mt-8 flex items-center justify-center gap-4"
    >
      {hasPrevious ? (
        <Link
          href={buildDealsPageHref(searchParams, page - 1, basePath)}
          className={linkClass}
        >
          Sebelum
        </Link>
      ) : (
        <span className={disabledClass} aria-disabled="true">
          Sebelum
        </span>
      )}

      <span className="text-sm text-ink-500 tabular-nums">
        Halaman {page} daripada {totalPages}
      </span>

      {hasNext ? (
        <Link
          href={buildDealsPageHref(searchParams, page + 1, basePath)}
          className={linkClass}
        >
          Seterusnya
        </Link>
      ) : (
        <span className={disabledClass} aria-disabled="true">
          Seterusnya
        </span>
      )}
    </nav>
  );
}
