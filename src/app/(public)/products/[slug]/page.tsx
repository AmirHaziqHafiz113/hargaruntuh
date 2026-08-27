import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { cache } from "react";

import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
import { ProductListingsTable } from "@/components/products/ProductListingsTable";
import { ProductPriceHistoryTable } from "@/components/products/ProductPriceHistoryTable";
import { ProductPricePanel } from "@/components/products/ProductPricePanel";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { Container } from "@/components/ui/Container";
import { DealImage } from "@/components/ui/DealImage";
import { GenericCategoryIcon } from "@/components/ui/GenericCategoryIcon";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { isKnownCategorySlug } from "@/config/categories";
import { siteConfig } from "@/config/site";
import { getDictionary } from "@/i18n/get-dictionary";
import type { Dictionary } from "@/i18n/get-dictionary";
import { getPriceIntelligenceLabel } from "@/lib/products/labels";
import { buildPriceHistoryRows } from "@/lib/products/price-history-view";
import {
  getPublicListingPriceHistory,
  getPublicProductBySlug,
} from "@/lib/products/public-product";
import { selectPrimaryListing } from "@/lib/products/selection";
import type { PublicProduct } from "@/lib/products/types";
import { calculatePriceAnalytics } from "@/pricing/analytics";

/**
 * Deal/price data changes continuously (ingestion + re-evaluation), so this
 * page must not freeze at build time. Same low-complexity MVP revalidation
 * window as the homepage and /deals.
 */
export const revalidate = 60;

/**
 * Deduped per request: generateMetadata and the page component below both
 * need the same product, and without this each would trigger its own round
 * trip to Supabase for an identical query.
 */
const loadProduct = cache(getPublicProductBySlug);

function buildDescription(product: PublicProduct, dictionary: Dictionary): string {
  const marketplaceNames = Array.from(
    new Set(product.listings.map((listing) => listing.marketplaceName))
  );

  const d = dictionary.productDetail;

  const parts = [
    product.brand ? d.descriptionByBrand(product.name, product.brand) : d.descriptionNoBrand(product.name),
  ];

  parts.push(
    marketplaceNames.length > 0
      ? d.descriptionAvailableAt(marketplaceNames.join(", "))
      : d.descriptionNoActiveSeller
  );

  parts.push(d.descriptionTracksHistory(siteConfig.name));

  return parts.join(" ");
}

export async function generateMetadata(
  props: PageProps<"/products/[slug]">
): Promise<Metadata> {
  const { slug } = await props.params;
  const [result, { dictionary }] = await Promise.all([loadProduct(slug), getDictionary()]);

  // Unknown slug: no fabricated title/description for a product page that
  // doesn't exist — the page itself calls notFound() below.
  if (result.status !== "ok") {
    return {};
  }

  return {
    title: `${result.product.name} ${dictionary.productDetail.metaTitleSuffix}`,
    description: buildDescription(result.product, dictionary),
  };
}

export default async function ProductPage(props: PageProps<"/products/[slug]">) {
  const { slug } = await props.params;
  const [result, { dictionary }] = await Promise.all([loadProduct(slug), getDictionary()]);

  if (result.status === "not_found") {
    notFound();
  }

  if (result.status === "error") {
    return (
      <section className="pt-8 pb-16 sm:pt-12">
        <Container>
          <DealsStateMessage tone="error" message={dictionary.common.loadingError} />
        </Container>
      </section>
    );
  }

  const { product } = result;
  const primaryListing = selectPrimaryListing(product.listings);

  let priceSection: ReactNode = (
    <DealsStateMessage tone="empty" message={dictionary.productDetail.noActiveSeller} />
  );

  if (primaryListing) {
    const priceHistoryResult = await getPublicListingPriceHistory(
      primaryListing.listingId
    );
    // A price-history read failure degrades to "no history recorded" rather
    // than crashing or exposing the failure — calculatePriceAnalytics already
    // handles an empty series gracefully (see src/pricing/analytics.ts).
    const observations =
      priceHistoryResult.status === "ok" ? priceHistoryResult.observations : [];
    const analytics = calculatePriceAnalytics(
      primaryListing.listingId,
      primaryListing.currentPrice,
      observations
    );
    const historyRows = buildPriceHistoryRows(observations);
    const priceLabel = getPriceIntelligenceLabel(analytics, dictionary);

    priceSection = (
      <>
        <ProductPricePanel
          listing={primaryListing}
          analytics={analytics}
          priceLabel={priceLabel}
          dictionary={dictionary}
        />

        <div className="mt-8">
          <h2 className="mb-3 text-lg font-bold text-ink-900">{dictionary.productDetail.priceHistoryHeading}</h2>
          <ProductPriceHistoryTable rows={historyRows} dictionary={dictionary} />
        </div>
      </>
    );
  }

  const heroImage = primaryListing?.imageUrl ?? product.imageUrl ?? null;

  return (
    <section className="pt-8 pb-16 sm:pt-12">
      <Container>
        <div className="grid gap-8 lg:grid-cols-[minmax(0,320px)_1fr]">
          <div className="relative flex aspect-square items-center justify-center overflow-hidden rounded-xl border border-line bg-canvas text-ink-400">
            {isKnownCategorySlug(product.categorySlug) ? (
              <CategoryIcon name={product.categorySlug} className="h-20 w-20" />
            ) : (
              <GenericCategoryIcon className="h-20 w-20" />
            )}

            {heroImage ? (
              <div className="absolute inset-0">
                <DealImage
                  src={heroImage}
                  alt={product.name}
                  className="h-full w-full object-cover"
                />
              </div>
            ) : null}
          </div>

          <div>
            {product.categoryName ? (
              isKnownCategorySlug(product.categorySlug) ? (
                <Link
                  href={`/category/${product.categorySlug}`}
                  className="text-xs font-semibold text-brand-600 hover:text-brand-700"
                >
                  {product.categoryName}
                </Link>
              ) : (
                <span className="text-xs font-semibold text-ink-500">
                  {product.categoryName}
                </span>
              )
            ) : null}

            <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink-900 sm:text-3xl">
              {product.name}
            </h1>

            {product.brand ? (
              <p className="mt-1 text-sm text-ink-500">{product.brand}</p>
            ) : null}

            {product.description ? (
              <p className="mt-3 text-sm text-ink-700">{product.description}</p>
            ) : null}

            <div className="mt-6">{priceSection}</div>
          </div>
        </div>

        {product.listings.length > 0 ? (
          <div className="mt-10">
            <SectionHeading
              title={dictionary.productDetail.priceOptionsHeading}
              description={dictionary.productDetail.priceOptionsDescription(siteConfig.name)}
            />
            <ProductListingsTable listings={product.listings} dictionary={dictionary} />
          </div>
        ) : null}
      </Container>
    </section>
  );
}
