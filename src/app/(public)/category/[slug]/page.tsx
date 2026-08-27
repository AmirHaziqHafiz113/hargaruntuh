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
 * rendering, which is correct here since sort/page/marketplace all come from
 * the URL. getDictionary() (headers()/cookies()) would opt it into dynamic
 * rendering either way.
 */

function findCategory(slug: string) {
  return categories.find((category) => category.slug === slug);
}

export async function generateMetadata(
  props: PageProps<"/category/[slug]">
): Promise<Metadata> {
  const { slug } = await props.params;
  const category = findCategory(slug);

  // Unknown slug: no fabricated title/description for a category page that
  // doesn't exist — the page itself calls notFound() below.
  if (!category) {
    return {};
  }

  return {
    title: `${category.name} Deals`,
    description: `Find the latest deals and price drops for ${category.name}, detected from real prices by ${siteConfig.name}.`,
  };
}

export default async function CategoryPage(props: PageProps<"/category/[slug]">) {
  const { slug } = await props.params;
  const category = findCategory(slug);

  if (!category) {
    notFound();
  }

  const rawSearchParams = await props.searchParams;
  // The route fixes the category; a `?category=` in the query string (if
  // someone hand-edited the URL) is overridden rather than honored, since the
  // path segment is the actual source of truth here.
  const filters = { ...parseDealFilters(rawSearchParams), categorySlug: category.slug };
  const [result, { dictionary }] = await Promise.all([
    getPublicDealsPage(filters),
    getDictionary(),
  ]);

  const basePath = `/category/${category.slug}`;

  return (
    <section className="pt-8 pb-16 sm:pt-12">
      <Container>
        <SectionHeading
          title={`${category.name} ${dictionary.categoryPage.titleSuffix}`}
          description={category.description}
        />

        <LandingSortForm
          action={basePath}
          sort={filters.sort}
          dictionary={dictionary}
          crossFilter={{
            name: "marketplace",
            label: dictionary.deals.marketplace,
            value: filters.marketplaceSlug ?? "",
            options: realMarketplaces.map((marketplace) => ({
              value: marketplace.id,
              label: marketplace.label,
            })),
          }}
        />

        <div className="mt-6">
          <DealLandingContent
            result={result}
            emptyMessage={dictionary.categoryPage.emptyDeals}
            basePath={basePath}
            searchParams={rawSearchParams}
            dictionary={dictionary}
          />
        </div>
      </Container>
    </section>
  );
}
