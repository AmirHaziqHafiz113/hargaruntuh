import type { Metadata } from "next";
import Link from "next/link";

import { DealFilterForm } from "@/components/deals/DealFilterForm";
import { DealPagination } from "@/components/deals/DealPagination";
import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
import { Container } from "@/components/ui/Container";
import { DealCard } from "@/components/ui/DealCard";
import { MobileFilterSheet } from "@/components/ui/MobileFilterSheet";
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
  const [result, { dictionary, locale }] = await Promise.all([
    getPublicDealsPage(filters),
    getDictionary(),
  ]);

  const activeFilterCount = [
    filters.marketplaceSlug,
    filters.categorySlug,
    filters.minDiscount,
    filters.minPrice,
    filters.maxPrice,
  ].filter((value) => value !== undefined).length;
  const hasActiveFilters = activeFilterCount > 0;

  return (
    <section className="pt-8 pb-16 sm:pt-12">
      <Container>
        <SectionHeading level="h1" title={dictionary.deals.pageTitle} />

        <MobileFilterSheet
          triggerLabel={dictionary.common.filters}
          closeLabel={dictionary.common.closeFilters}
          activeCount={activeFilterCount}
        >
          <DealFilterForm filters={filters} dictionary={dictionary} />
        </MobileFilterSheet>

        {hasActiveFilters ? (
          <p className="mt-3 flex items-center gap-2 text-xs text-ink-500">
            <span className="tabular-nums">{dictionary.common.activeFilterCount(activeFilterCount)}</span>
            <span aria-hidden="true">·</span>
            <Link href="/deals" className="font-semibold text-brand-600 hover:text-brand-700">
              {dictionary.common.clearFilters}
            </Link>
          </p>
        ) : null}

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
                    <DealCard deal={deal} className="w-full" dictionary={dictionary} locale={locale} />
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
