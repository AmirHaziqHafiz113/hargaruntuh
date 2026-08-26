import { DealPagination } from "@/components/deals/DealPagination";
import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
import { DealCard } from "@/components/ui/DealCard";
import type { RawSearchParams } from "@/lib/deals/filters";
import type { PublicDealsPageResult } from "@/lib/deals/types";

interface DealLandingContentProps {
  result: PublicDealsPageResult;
  /** Context-specific copy for the zero-results case, e.g. "Belum ada deal aktif dalam kategori ini." */
  emptyMessage: string;
  /** e.g. "/category/gaming" — used to build Previous/Next hrefs. */
  basePath: string;
  searchParams: RawSearchParams;
}

/**
 * The count text + deal grid + pagination + empty/error fallback shared by
 * /category/[slug] and /marketplace/[slug]. Not used by /deals, which has its
 * own richer filter state (a "cleared vs genuinely empty" distinction tied to
 * its full filter form) that doesn't map cleanly onto this simpler shape.
 */
export function DealLandingContent({
  result,
  emptyMessage,
  basePath,
  searchParams,
}: DealLandingContentProps) {
  if (result.status === "error") {
    return <DealsStateMessage tone="error" />;
  }

  if (result.deals.length === 0) {
    return <DealsStateMessage tone="empty" message={emptyMessage} />;
  }

  return (
    <>
      <p className="mb-4 text-sm text-ink-500 tabular-nums">
        Menunjukkan {(result.page - 1) * result.pageSize + 1}–
        {Math.min(result.page * result.pageSize, result.total)} daripada{" "}
        {result.total} deal
      </p>

      <ul className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
        {result.deals.map((deal) => (
          <li key={deal.dealId} className="flex">
            <DealCard deal={deal} className="w-full" />
          </li>
        ))}
      </ul>

      <DealPagination
        page={result.page}
        totalPages={result.totalPages}
        searchParams={searchParams}
        basePath={basePath}
      />
    </>
  );
}
