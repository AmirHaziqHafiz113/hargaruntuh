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

export async function generateMetadata(
  props: PageProps<"/marketplace/[slug]">
): Promise<Metadata> {
  const { slug } = await props.params;
  const marketplace = findMarketplace(slug);

  if (!marketplace) {
    return {};
  }

  return {
    title: `${marketplace.label} Deals & Price Drops`,
    description: `The latest deals and price drops from ${marketplace.label}, detected from real price changes by ${siteConfig.name}.`,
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
  const [result, { dictionary }] = await Promise.all([
    getPublicDealsPage(filters),
    getDictionary(),
  ]);

  const basePath = `/marketplace/${marketplace.id}`;

  return (
    <section className="pt-8 pb-16 sm:pt-12">
      <Container>
        <SectionHeading
          title={`${marketplace.label} ${dictionary.marketplacePage.titleSuffix}`}
          description={dictionary.marketplacePage.description(marketplace.label, siteConfig.name)}
        />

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
              label: category.name,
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
          />
        </div>
      </Container>
    </section>
  );
}
