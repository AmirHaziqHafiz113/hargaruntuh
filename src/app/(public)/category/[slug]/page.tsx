import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { DealLandingContent } from "@/components/deals/DealLandingContent";
import { LandingSortForm } from "@/components/deals/LandingSortForm";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { categories } from "@/config/categories";
import { realMarketplaces } from "@/config/marketplaces";
import { parseDealFilters } from "@/lib/deals/filters";
import { getPublicDealsPage } from "@/lib/deals/public-deals";

/**
 * No explicit `revalidate`/`dynamic` export: like /deals, reading
 * `searchParams` already opts this route into per-request dynamic
 * rendering, which is correct here since sort/page/marketplace all come from
 * the URL.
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
    title: `${category.name} Deals Malaysia`,
    description: `Cari deal dan price drop terkini untuk ${category.name} di Malaysia, dikesan daripada harga sebenar oleh HargaRuntuh.`,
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
  const result = await getPublicDealsPage(filters);

  const basePath = `/category/${category.slug}`;

  return (
    <section className="pt-8 pb-16 sm:pt-12">
      <Container>
        <SectionHeading
          title={`${category.name} Deals`}
          description={category.description}
        />

        <LandingSortForm
          action={basePath}
          sort={filters.sort}
          crossFilter={{
            name: "marketplace",
            label: "Marketplace",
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
            emptyMessage="Belum ada deal aktif dalam kategori ini."
            basePath={basePath}
            searchParams={rawSearchParams}
          />
        </div>
      </Container>
    </section>
  );
}
