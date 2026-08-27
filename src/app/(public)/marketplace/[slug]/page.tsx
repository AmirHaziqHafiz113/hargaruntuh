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
    title: `${marketplace.label} Malaysia Deals & Price Drops`,
    description: `Deal dan price drop terkini dari ${marketplace.label}, dikesan daripada perubahan harga sebenar oleh HargaRuntuh.`,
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
  const result = await getPublicDealsPage(filters);

  const basePath = `/marketplace/${marketplace.id}`;

  return (
    <section className="pt-8 pb-16 sm:pt-12">
      <Container>
        <SectionHeading
          title={`${marketplace.label} Deals`}
          description={`Deal aktif terkini dari ${marketplace.label}, dikemas kini oleh HargaRuntuh.`}
        />

        <LandingSortForm
          action={basePath}
          sort={filters.sort}
          crossFilter={{
            name: "category",
            label: "Kategori",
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
            emptyMessage={`Belum ada deal aktif dari ${marketplace.label} sekarang.`}
            basePath={basePath}
            searchParams={rawSearchParams}
          />
        </div>
      </Container>
    </section>
  );
}
