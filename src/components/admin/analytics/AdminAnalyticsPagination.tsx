import Link from "next/link";

import { buildAdminQueryHref, type RawSearchParams } from "@/lib/admin/query";

interface AdminAnalyticsPaginationProps {
  basePath: string;
  searchParams: RawSearchParams;
  /** e.g. "productsPage" — the section-specific page param, distinct from the other sections sharing this page. */
  pageParam: string;
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
}

const linkClass =
  "inline-flex h-9 items-center justify-center rounded-lg border border-line px-3 text-xs font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600";
const disabledClass = "inline-flex h-9 items-center justify-center rounded-lg border border-line px-3 text-xs font-semibold text-ink-300";

/**
 * Previous/Next + "Showing X-Y of Z", scoped to one independently-paginated
 * section of /admin/analytics (Top Products, Top Deals, or Recent Clicks) —
 * see src/lib/admin/analytics/filters.ts's own doc for why each section
 * uses its own `{section}Page` param name rather than a shared bare `page`.
 * Omits itself entirely when there is only one page.
 */
export function AdminAnalyticsPagination({
  basePath,
  searchParams,
  pageParam,
  page,
  totalPages,
  total,
  pageSize,
}: AdminAnalyticsPaginationProps) {
  if (total === 0) {
    return null;
  }

  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
      <p className="text-xs text-ink-500 tabular-nums">
        Menunjukkan {from}–{to} daripada {total}
      </p>

      {totalPages > 1 ? (
        <div className="flex items-center gap-2">
          {page > 1 ? (
            <Link href={buildAdminQueryHref(basePath, searchParams, { [pageParam]: page - 1 })} className={linkClass}>
              Sebelum
            </Link>
          ) : (
            <span className={disabledClass} aria-disabled="true">
              Sebelum
            </span>
          )}

          <span className="text-xs text-ink-500 tabular-nums">
            Halaman {page} / {totalPages}
          </span>

          {page < totalPages ? (
            <Link href={buildAdminQueryHref(basePath, searchParams, { [pageParam]: page + 1 })} className={linkClass}>
              Seterusnya
            </Link>
          ) : (
            <span className={disabledClass} aria-disabled="true">
              Seterusnya
            </span>
          )}
        </div>
      ) : null}
    </div>
  );
}
