import type { Metadata } from "next";

import { DealFilterForm } from "@/components/deals/DealFilterForm";
import { DealPagination } from "@/components/deals/DealPagination";
import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
import { Container } from "@/components/ui/Container";
import { DealCard } from "@/components/ui/DealCard";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { parseDealFilters } from "@/lib/deals/filters";
import { getPublicDealsPage } from "@/lib/deals/public-deals";

export const metadata: Metadata = {
  title: "Semua Deal",
  description:
    "Semua deal aktif HargaRuntuh — tapis ikut marketplace, kategori, diskaun dan harga.",
};

/**
 * No explicit `revalidate`/`dynamic` export here, unlike the homepage:
 * reading `searchParams` is itself a Request-time API that already opts this
 * page into per-request dynamic rendering (see
 * node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/page.md),
 * so every filter/sort/page combination is always queried fresh. That's the
 * correct behavior for a page whose entire output is a function of the URL.
 */
export default async function DealsPage(props: PageProps<"/deals">) {
  const rawSearchParams = await props.searchParams;
  const filters = parseDealFilters(rawSearchParams);
  const result = await getPublicDealsPage(filters);

  const hasActiveFilters =
    filters.marketplaceSlug !== undefined ||
    filters.categorySlug !== undefined ||
    filters.minDiscount !== undefined ||
    filters.minPrice !== undefined ||
    filters.maxPrice !== undefined;

  return (
    <section className="pt-8 pb-16 sm:pt-12">
      <Container>
        <SectionHeading title="Semua Deal" />

        <DealFilterForm filters={filters} />

        <div className="mt-6">
          {result.status === "error" ? (
            <DealsStateMessage tone="error" />
          ) : result.deals.length === 0 ? (
            <DealsStateMessage tone={hasActiveFilters ? "empty-filtered" : "empty"} />
          ) : (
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
                searchParams={rawSearchParams}
              />
            </>
          )}
        </div>
      </Container>
    </section>
  );
}
