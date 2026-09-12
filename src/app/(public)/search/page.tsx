import type { Metadata } from "next";

import { DealPagination } from "@/components/deals/DealPagination";
import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
import { ProductSearchCard } from "@/components/products/ProductSearchCard";
import { ProductSearchForm } from "@/components/products/ProductSearchForm";
import { SearchBrowseSuggestions } from "@/components/products/SearchBrowseSuggestions";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { siteConfig } from "@/config/site";
import { getDictionary } from "@/i18n/get-dictionary";
import { parseProductSearchFilters } from "@/lib/products/search-filters";
import { searchPublicProducts } from "@/lib/products/public-product-search";
import { withPublicPerfLog } from "@/lib/perf/public-perf-log";
import { NOINDEX_FOLLOW } from "@/lib/seo/metadata";

/**
 * No explicit `revalidate`/`dynamic` export, same reasoning as /deals: reading
 * `searchParams` already opts this page into per-request dynamic rendering
 * (see node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/page.md),
 * so every query/sort/page combination is always searched fresh.
 */

/**
 * Metadata never needs the search RESULTS — only the (already-normalized)
 * query string — so this never touches the database, unlike
 * /category/[slug] or /products/[slug]'s generateMetadata.
 */
export async function generateMetadata(
  props: PageProps<"/search">
): Promise<Metadata> {
  const [filters, { dictionary }] = await Promise.all([
    parseProductSearchFilters(await props.searchParams),
    getDictionary(),
  ]);

  // /search is never indexed — result relevance depends entirely on a
  // free-text query, so no single URL here is worth ranking. Still
  // crawlable (follow: true) so links elsewhere on the site remain
  // discoverable.
  if (filters.query.length === 0) {
    return {
      title: dictionary.search.metaTitleDefault,
      description: dictionary.search.metaDescriptionDefault(siteConfig.name),
      robots: NOINDEX_FOLLOW,
    };
  }

  return {
    title: dictionary.search.metaTitleWithQuery(filters.query),
    description: dictionary.search.metaDescriptionWithQuery(filters.query, siteConfig.name),
    robots: NOINDEX_FOLLOW,
  };
}

export default async function SearchPage(props: PageProps<"/search">) {
  const rawSearchParams = await props.searchParams;
  const filters = parseProductSearchFilters(rawSearchParams);

  // searchPublicProducts() is safe to call unconditionally (it short-circuits
  // to an empty result for a blank query without touching the database), but
  // the page still branches explicitly on `filters.query` for copy: "search
  // something" reads very differently from "no products matched".
  const [result, { dictionary }] = await Promise.all([
    withPublicPerfLog("/search", "search_query", () => searchPublicProducts(filters)),
    getDictionary(),
  ]);

  return (
    <section className="pt-8 pb-16 sm:pt-12">
      <Container>
        <SectionHeading
          level="h1"
          title={dictionary.search.pageTitle}
          description={
            filters.query.length > 0
              ? dictionary.search.promptWithQuery(filters.query)
              : dictionary.search.promptDefault
          }
        />

        <ProductSearchForm query={filters.query} sort={filters.sort} dictionary={dictionary} />

        <div className="mt-6">
          {filters.query.length === 0 ? (
            <div>
              <DealsStateMessage tone="empty" message={dictionary.search.promptEmptyState} />
              <SearchBrowseSuggestions dictionary={dictionary} />
            </div>
          ) : result.status === "error" ? (
            <DealsStateMessage tone="error" message={dictionary.search.errorLoading} />
          ) : result.items.length === 0 ? (
            <div>
              <DealsStateMessage tone="empty" message={dictionary.search.noResults(filters.query)} />
              <SearchBrowseSuggestions dictionary={dictionary} />
            </div>
          ) : (
            <>
              <p className="mb-4 text-sm text-ink-500 tabular-nums">
                {dictionary.search.resultCount(
                  (result.page - 1) * result.pageSize + 1,
                  Math.min(result.page * result.pageSize, result.total),
                  result.total
                )}
              </p>

              <ul className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
                {result.items.map((item) => (
                  <li key={item.productId} className="flex">
                    <ProductSearchCard item={item} className="w-full" dictionary={dictionary} />
                  </li>
                ))}
              </ul>

              <DealPagination
                page={result.page}
                totalPages={result.totalPages}
                searchParams={rawSearchParams}
                basePath="/search"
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
