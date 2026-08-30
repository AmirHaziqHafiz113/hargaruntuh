import { DealPagination } from "@/components/deals/DealPagination";
import type { RawSearchParams } from "@/lib/deals/filters";

interface AdminPaginationProps {
  page: number;
  totalPages: number;
  searchParams: RawSearchParams;
  basePath: string;
}

/**
 * The admin-facing wrapper around the shared DealPagination — same
 * reasoning as AdminEmptyState.tsx: DealPagination defaults to Malay
 * copy for its historical admin callers, and every public page already
 * overrides those defaults with its own localized labels. This wrapper
 * bakes in English defaults for every /admin/* page, leaving
 * DealPagination's own default values (and every public call site) fully
 * untouched.
 */
export function AdminPagination({ page, totalPages, searchParams, basePath }: AdminPaginationProps) {
  return (
    <DealPagination
      page={page}
      totalPages={totalPages}
      searchParams={searchParams}
      basePath={basePath}
      previousLabel="Previous"
      nextLabel="Next"
      pageOfLabel={`Page ${page} of ${totalPages}`}
    />
  );
}
