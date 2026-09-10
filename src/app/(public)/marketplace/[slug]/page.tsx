import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { DealLandingContent } from "@/components/deals/DealLandingContent";
import { LandingSortForm } from "@/components/deals/LandingSortForm";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { categories } from "@/config/categories";
import { realMarketplaces } from "@/config/marketplaces";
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
import { buildBreadcrumbSchema, serializeJsonLd } from "@/lib/seo/schema";
import { absoluteUrl } from "@/lib/seo/site-url";

/**
 * No explicit `revalidate`/`dynamic` export: like /deals, reading
 * `searchParams` already opts this route into per-request dynamic
 * rendering.
 */

// "other" is deliberately excluded from `realMarketplaces` (see
// config/marketplaces.ts) — it isn't a real row in `marketplaces`, so
// /marketplace/other must 404 rather than render an always-empty page.
function findMarketplace(slug: string) {
  return realMarketplaces.find((marketplace) => marketplace.id === slug);
}

/** Same clean-canonical + conditional-noindex policy as /category/[slug] (see that page's own generateMetadata doc). */
export async function generateMetadata(
  props: PageProps<"/marketplace/[slug]">
): Promise<Metadata> {
  const [{ slug }, searchParams] = await Promise.all([props.params, props.searchParams]);
  const marketplace = findMarketplace(slug);

  if (!marketplace) {
    return {};
  }

  const title = `${marketplace.label} Deals & Price Drops`;
  const description = `The latest deals and price drops from ${marketplace.label}, detected from real price changes by ${siteConfig.name}.`;
  const path = `/marketplace/${marketplace.id}`;

  return {
    title,
    description,
    alternates: canonicalAlternates(path),
    openGraph: buildOpenGraph({ title, description, path }),
    twitter: buildTwitter({ title, description }),
    ...(hasQueryParams(searchParams) ? { robots: NOINDEX_FOLLOW } : {}),
  };
}

export default async function MarketplacePage(
  props: PageProps<"/marketplace/[slug]">
) {
  const { slug } = await props.params;
  const marketplace = findMarketplace(slug);

  if (!marketplace) {
    notFound();
  }

  const rawSearchParams = await props.searchParams;
  // The route fixes the marketplace; a `?marketplace=` in the query string is
  // overridden rather than honored, since the path segment is the actual
  // source of truth here.
  const filters = {
    ...parseDealFilters(rawSearchParams),
    marketplaceSlug: marketplace.id,
  };
  const [result, { dictionary, locale }] = await Promise.all([
    getPublicDealsPage(filters),
    getDictionary(),
  ]);

  const basePath = `/marketplace/${marketplace.id}`;

  const breadcrumbJsonLd = buildBreadcrumbSchema([
    { name: dictionary.productDetail.breadcrumbHome, url: absoluteUrl("/") },
    { name: marketplace.label, url: absoluteUrl(basePath) },
  ]);

  return (
    <section className="pt-8 pb-16 sm:pt-12">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumbJsonLd) }}
      />
      <Container>
        <div className="flex items-center gap-3">
          <span className={`inline-flex h-11 items-center rounded-lg px-3 text-sm font-bold ring-1 ring-inset ${marketplace.badgeClass}`}>
            {marketplace.label}
          </span>
          <div className="min-w-0 flex-1">
            <SectionHeading
              level="h1"
              title={`${marketplace.label} ${dictionary.marketplacePage.titleSuffix}`}
              description={dictionary.marketplacePage.description(marketplace.label, siteConfig.name)}
            />
          </div>
        </div>

        <LandingSortForm
          action={basePath}
          sort={filters.sort}
          dictionary={dictionary}
          crossFilter={{
            name: "category",
            label: dictionary.deals.category,
            value: filters.categorySlug ?? "",
            options: categories.map((category) => ({
              value: category.slug,
              label: dictionary.categories[category.slug]?.name ?? category.name,
            })),
          }}
        />

        <div className="mt-6">
          <DealLandingContent
            result={result}
            emptyMessage={dictionary.marketplacePage.emptyDeals(marketplace.label)}
            basePath={basePath}
            searchParams={rawSearchParams}
            dictionary={dictionary}
            locale={locale}
          />
        </div>
      </Container>
    </section>
  );
}
