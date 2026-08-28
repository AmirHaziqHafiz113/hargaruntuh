import type { Metadata } from "next";
import Link from "next/link";

import { DealPagination } from "@/components/deals/DealPagination";
import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
import { ProductCatalogForm } from "@/components/products/ProductCatalogForm";
import { ProductSearchCard } from "@/components/products/ProductSearchCard";
import { Container } from "@/components/ui/Container";
import { MobileFilterSheet } from "@/components/ui/MobileFilterSheet";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { siteConfig } from "@/config/site";
import { getDictionary } from "@/i18n/get-dictionary";
import { parseProductCatalogFilters } from "@/lib/products/catalog-filters";
import { getPublicProductsPage } from "@/lib/products/public-product-catalog";
import {
  buildOpenGraph,
  buildTwitter,
  canonicalAlternates,
  hasQueryParams,
  NOINDEX_FOLLOW,
} from "@/lib/seo/metadata";

const PRODUCTS_TITLE = "Products & Price Tracking";
const PRODUCTS_DESCRIPTION = `Every product ${siteConfig.name} tracks across supported online stores — current price, marketplace count and active deals in one place.`;

/** Same clean-canonical + conditional-noindex policy as /deals (see that page's own generateMetadata doc). */
export async function generateMetadata(props: PageProps<"/products">): Promise<Metadata> {
  const searchParams = await props.searchParams;

  return {
    title: PRODUCTS_TITLE,
    description: PRODUCTS_DESCRIPTION,
    alternates: canonicalAlternates("/products"),
    openGraph: buildOpenGraph({ title: PRODUCTS_TITLE, description: PRODUCTS_DESCRIPTION, path: "/products" }),
    twitter: buildTwitter({ title: PRODUCTS_TITLE, description: PRODUCTS_DESCRIPTION }),
    ...(hasQueryParams(searchParams) ? { robots: NOINDEX_FOLLOW } : {}),
  };
}

/**
 * No explicit `revalidate`/`dynamic` export, same reasoning as /deals:
 * reading `searchParams` already opts this page into per-request dynamic
 * rendering, so every filter/sort/page combination is always queried fresh.
 */
export default async function ProductsPage(props: PageProps<"/products">) {
  const rawSearchParams = await props.searchParams;
  const filters = parseProductCatalogFilters(rawSearchParams);
  const [result, { dictionary }] = await Promise.all([
    getPublicProductsPage(filters),
    getDictionary(),
  ]);

  const activeFilterCount = [
    filters.categorySlug,
    filters.marketplaceSlug,
    filters.dealFilter !== "all" ? filters.dealFilter : undefined,
  ].filter((value) => value !== undefined).length;
  const hasActiveFilters = activeFilterCount > 0;

  return (
    <section className="pt-8 pb-16 sm:pt-12">
      <Container>
        <SectionHeading
          level="h1"
          title={dictionary.products.pageTitle}
          description={dictionary.products.pageDescription(siteConfig.name)}
        />

        <MobileFilterSheet
          triggerLabel={dictionary.common.filters}
          closeLabel={dictionary.common.closeFilters}
          activeCount={activeFilterCount}
        >
          <ProductCatalogForm filters={filters} dictionary={dictionary} />
        </MobileFilterSheet>

        {hasActiveFilters ? (
          <p className="mt-3 flex items-center gap-2 text-xs text-ink-500">
            <span className="tabular-nums">{dictionary.common.activeFilterCount(activeFilterCount)}</span>
            <span aria-hidden="true">·</span>
            <Link href="/products" className="font-semibold text-brand-600 hover:text-brand-700">
              {dictionary.common.clearFilters}
            </Link>
          </p>
        ) : null}

        <div className="mt-6">
          {result.status === "error" ? (
            <DealsStateMessage tone="error" message={dictionary.common.loadingError} />
          ) : result.items.length === 0 ? (
            <DealsStateMessage
              tone={hasActiveFilters ? "empty-filtered" : "empty"}
              message={hasActiveFilters ? dictionary.products.emptyFiltered : dictionary.products.emptyDefault}
              clearFiltersLabel={dictionary.common.clearFilters}
              clearFiltersHref="/products"
            />
          ) : (
            <>
              <p className="mb-4 text-sm text-ink-500 tabular-nums">
                {dictionary.products.resultCount(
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
                basePath="/products"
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
