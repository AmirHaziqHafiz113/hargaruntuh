import type { Metadata } from "next";

import { DealFilterForm } from "@/components/deals/DealFilterForm";
import { DealPagination } from "@/components/deals/DealPagination";
import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
import { Container } from "@/components/ui/Container";
import { DealCard } from "@/components/ui/DealCard";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { siteConfig } from "@/config/site";
import { getDictionary } from "@/i18n/get-dictionary";
import { parseDealFilters } from "@/lib/deals/filters";
import { getPublicDealsPage } from "@/lib/deals/public-deals";
import {
  buildOpenGraph,
  buildTwitter,
  canonicalAlternates,
  hasQueryParams,
  NOINDEX_FOLLOW,
} from "@/lib/seo/metadata";

const DEALS_TITLE = "All Deals";
const DEALS_DESCRIPTION = `Every active deal on ${siteConfig.name} — filter by marketplace, category, discount and price.`;

/**
 * Canonical always points at the clean `/deals` route. Any query parameter
 * at all (marketplace/category/discount/price filter, sort, or page) is
 * treated as a non-canonical variant and gets `noindex, follow` — crawlable
 * for navigation, but Google should only ever index the clean landing URL,
 * not every filter/sort/page permutation (see src/lib/seo/metadata.ts).
 */
export async function generateMetadata(props: PageProps<"/deals">): Promise<Metadata> {
  const searchParams = await props.searchParams;

  return {
    title: DEALS_TITLE,
    description: DEALS_DESCRIPTION,
    alternates: canonicalAlternates("/deals"),
    openGraph: buildOpenGraph({ title: DEALS_TITLE, description: DEALS_DESCRIPTION, path: "/deals" }),
    twitter: buildTwitter({ title: DEALS_TITLE, description: DEALS_DESCRIPTION }),
    ...(hasQueryParams(searchParams) ? { robots: NOINDEX_FOLLOW } : {}),
  };
}

/**
 * No explicit `revalidate`/`dynamic` export here, unlike the homepage:
 * reading `searchParams` is itself a Request-time API that already opts this
 * page into per-request dynamic rendering (see
 * node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/page.md),
 * so every filter/sort/page combination is always queried fresh. That's the
 * correct behavior for a page whose entire output is a function of the URL.
 * getDictionary() (headers()/cookies()) would opt it into dynamic rendering
 * either way.
 */
export default async function DealsPage(props: PageProps<"/deals">) {
  const rawSearchParams = await props.searchParams;
  const filters = parseDealFilters(rawSearchParams);
  const [result, { dictionary }] = await Promise.all([
    getPublicDealsPage(filters),
    getDictionary(),
  ]);

  const hasActiveFilters =
    filters.marketplaceSlug !== undefined ||
    filters.categorySlug !== undefined ||
    filters.minDiscount !== undefined ||
    filters.minPrice !== undefined ||
    filters.maxPrice !== undefined;

  return (
    <section className="pt-8 pb-16 sm:pt-12">
      <Container>
        <SectionHeading title={dictionary.deals.pageTitle} />

        <DealFilterForm filters={filters} dictionary={dictionary} />

        <div className="mt-6">
          {result.status === "error" ? (
            <DealsStateMessage tone="error" message={dictionary.deals.errorLoading} />
          ) : result.deals.length === 0 ? (
            <DealsStateMessage
              tone={hasActiveFilters ? "empty-filtered" : "empty"}
              message={hasActiveFilters ? dictionary.deals.emptyFiltered : dictionary.deals.emptyDefault}
              clearFiltersLabel={dictionary.common.clearFilters}
            />
          ) : (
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
                    <DealCard deal={deal} className="w-full" dictionary={dictionary} />
                  </li>
                ))}
              </ul>

              <DealPagination
                page={result.page}
                totalPages={result.totalPages}
                searchParams={rawSearchParams}
                previousLabel={dictionary.common.previous}
                nextLabel={dictionary.common.next}
                pageOfLabel={dictionary.common.pageOf(result.page, result.totalPages)}
              />
            </>
          )}
        </div>
      </Container>
    </section>
  );
}
