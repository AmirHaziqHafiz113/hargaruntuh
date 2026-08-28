import { DealPagination } from "@/components/deals/DealPagination";
import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
import { DealCard } from "@/components/ui/DealCard";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/get-dictionary";
import type { RawSearchParams } from "@/lib/deals/filters";
import type { PublicDealsPageResult } from "@/lib/deals/types";

interface DealLandingContentProps {
  result: PublicDealsPageResult;
  /** Context-specific copy for the zero-results case, e.g. "No active deals in this category yet." */
  emptyMessage: string;
  /** e.g. "/category/gaming" — used to build Previous/Next hrefs. */
  basePath: string;
  searchParams: RawSearchParams;
  dictionary: Dictionary;
  locale: Locale;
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
  dictionary,
  locale,
}: DealLandingContentProps) {
  if (result.status === "error") {
    return <DealsStateMessage tone="error" message={dictionary.deals.errorLoading} />;
  }

  if (result.deals.length === 0) {
    return <DealsStateMessage tone="empty" message={emptyMessage} />;
  }

  return (
    <>
      <p className="mb-4 text-sm text-ink-500 tabular-nums">
        {dictionary.deals.resultCount(
          (result.page - 1) * result.pageSize + 1,
          Math.min(result.page * result.pageSize, result.total),
          result.total
        )}
      </p>

      <ul className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
        {result.deals.map((deal) => (
          <li key={deal.dealId} className="flex">
            <DealCard deal={deal} className="w-full" dictionary={dictionary} locale={locale} />
          </li>
        ))}
      </ul>

      <DealPagination
        page={result.page}
        totalPages={result.totalPages}
        searchParams={searchParams}
        basePath={basePath}
        previousLabel={dictionary.common.previous}
        nextLabel={dictionary.common.next}
        pageOfLabel={dictionary.common.pageOf(result.page, result.totalPages)}
      />
    </>
  );
}
