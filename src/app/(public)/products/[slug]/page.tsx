import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { cache } from "react";

import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
import { MarketComparisonSection } from "@/components/products/MarketComparisonSection";
import { PriceHistoryChart } from "@/components/products/PriceHistoryChart";
import { ProductListingsTable } from "@/components/products/ProductListingsTable";
import { ProductPriceHistoryTable } from "@/components/products/ProductPriceHistoryTable";
import { ProductPricePanel } from "@/components/products/ProductPricePanel";
import { PriceAlertTrigger } from "@/components/products/PriceAlertTrigger";
import { buttonClasses } from "@/components/ui/Button";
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
import { selectPrimaryListing, selectProductImageCandidates } from "@/lib/products/selection";
import { selectLowestActiveListingPrice } from "@/alerts/lowest-price";
import { isPriceAlertDeliveryConfigured } from "@/alerts/delivery-config";
import { getTurnstileSiteKey } from "@/security/turnstile/config";
import type { PublicProduct, PublicProductListing } from "@/lib/products/types";
import { buildOpenGraph, buildTwitter, canonicalAlternates } from "@/lib/seo/metadata";
import { buildBreadcrumbSchema, buildProductSchema, serializeJsonLd } from "@/lib/seo/schema";
import { absoluteUrl } from "@/lib/seo/site-url";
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

  const { product } = result;
  const title = `${product.name} ${dictionary.productDetail.metaTitleSuffix}`;
  const description = buildDescription(product, dictionary);
  const path = `/products/${product.slug}`;
  // First candidate only — OpenGraph/Twitter/crawlers want one best-guess
  // image, not a client-side retry chain (see selectProductImageCandidates'
  // own doc for the full priority).
  const imageUrl = selectProductImageCandidates(product)[0] ?? null;

  return {
    title,
    description,
    alternates: canonicalAlternates(path),
    openGraph: buildOpenGraph({ title, description, path, imageUrl }),
    twitter: buildTwitter({ title, description, imageUrl }),
  };
}

/**
 * Home -> category (if known) -> product. See buildBreadcrumbSchema's own
 * doc — a category the site doesn't recognize (isKnownCategorySlug false)
 * is skipped rather than linked, matching how the visible category link
 * above the title already behaves.
 */
function buildProductBreadcrumbSchema(product: PublicProduct) {
  const items = [{ name: "Home", url: absoluteUrl("/") }];

  if (product.categoryName && isKnownCategorySlug(product.categorySlug)) {
    items.push({ name: product.categoryName, url: absoluteUrl(`/category/${product.categorySlug}`) });
  }

  items.push({ name: product.name, url: absoluteUrl(`/products/${product.slug}`) });

  return buildBreadcrumbSchema(items);
}

/**
 * The offer's URL is the affiliate redirect (/go/{listingId}) — the same
 * destination the visible price panel's CTA already links to (see
 * src/lib/go/resolve-listing.ts) — never the raw marketplace/affiliate URL
 * directly. Rating comes from the primary LISTING (Cheapskit has no
 * product-level aggregate rating today), and is omitted entirely by
 * buildProductSchema when it's missing or out of range — see that
 * function's own doc.
 */
function buildProductJsonLd(product: PublicProduct, primaryListing: PublicProductListing | null) {
  return buildProductSchema({
    name: product.name,
    description: product.description,
    // First candidate only — same reasoning as generateMetadata's own
    // imageUrl above (a schema.org Product needs one image, not a retry
    // chain).
    imageUrl: selectProductImageCandidates(product)[0] ?? null,
    brand: product.brand,
    canonicalUrl: absoluteUrl(`/products/${product.slug}`),
    offer: primaryListing
      ? {
          price: primaryListing.currentPrice,
          currency: primaryListing.currency,
          url: absoluteUrl(`/go/${primaryListing.listingId}`),
          stockStatus: primaryListing.stockStatus,
        }
      : null,
    rating:
      primaryListing?.rating != null && primaryListing.reviewCount != null
        ? { value: primaryListing.rating, reviewCount: primaryListing.reviewCount }
        : null,
  });
}

export default async function ProductPage(props: PageProps<"/products/[slug]">) {
  const { slug } = await props.params;
  const [result, { dictionary, locale }] = await Promise.all([loadProduct(slug), getDictionary()]);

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

        <MarketComparisonSection listing={primaryListing} dictionary={dictionary} locale={locale} />

        <div className="mt-8">
          <h2 className="mb-3 text-lg font-bold text-ink-900">{dictionary.productDetail.priceHistoryHeading}</h2>

          {historyRows.length > 0 ? (
            <>
              <PriceHistoryChart observations={observations} analytics={analytics} locale={locale} dictionary={dictionary} />

              <details className="mt-4">
                <summary className="cursor-pointer text-sm font-semibold text-brand-600 hover:text-brand-700">
                  {dictionary.productDetail.priceHistoryTableToggle}
                </summary>
                <div className="mt-3">
                  <ProductPriceHistoryTable rows={historyRows} dictionary={dictionary} locale={locale} />
                </div>
              </details>
            </>
          ) : (
            <ProductPriceHistoryTable rows={historyRows} dictionary={dictionary} locale={locale} />
          )}
        </div>
      </>
    );
  }

  // The alert is evaluated against the LOWEST active listing price for the
  // whole product (src/alerts/lowest-price.ts), which is not necessarily
  // `primaryListing` (that can be ranked by active-deal score instead of raw
  // price) — the "already met" hint the modal shows must be honest about the
  // SAME price the alert will actually compare against, not a different one.
  const lowestActiveListing = selectLowestActiveListingPrice(
    product.listings.map((listing) => ({ listingId: listing.listingId, currentPrice: listing.currentPrice }))
  );

  // Ordered candidate list, not one winning URL — see
  // selectProductImageCandidates' own doc. Deliberately decoupled from
  // `primaryListing` (which stays CTA/pricing-only, unchanged).
  const heroImageCandidates = selectProductImageCandidates(product);
  const productJsonLd = buildProductJsonLd(product, primaryListing);
  const breadcrumbJsonLd = buildProductBreadcrumbSchema(product);

  return (
    <section className="pt-8 pb-16 sm:pt-12">
      <script
        type="application/ld+json"
        // Safe by construction: buildProductSchema/buildBreadcrumbSchema never
        // emit invalid/fabricated fields, and serializeJsonLd escapes "<" so
        // no string field (e.g. a marketplace-supplied title) can break out
        // of this script tag — see src/lib/seo/schema.ts.
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(productJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumbJsonLd) }}
      />

      <Container>
        <div className="grid gap-8 lg:grid-cols-[minmax(0,320px)_1fr]">
          <div className="relative flex aspect-square items-center justify-center overflow-hidden rounded-xl border border-line bg-canvas text-ink-400">
            {isKnownCategorySlug(product.categorySlug) ? (
              <CategoryIcon name={product.categorySlug} className="h-20 w-20" />
            ) : (
              <GenericCategoryIcon className="h-20 w-20" />
            )}

            {heroImageCandidates.length > 0 ? (
              <div className="absolute inset-0">
                <DealImage
                  srcs={heroImageCandidates}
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

            {primaryListing ? (
              <div className="mt-4">
                {/* Goes through the server-side redirect (src/app/go/[listingId]/route.ts), same as ProductListingsTable's own CTA — never straight to a marketplace URL. Plain <a>, not ButtonLink, so target/rel can be set for a link that behaves like leaving the site. */}
                <a
                  href={`/go/${primaryListing.listingId}?placement=product-page-hero`}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className={buttonClasses("primary", "lg", "w-full sm:w-auto")}
                >
                  {dictionary.productDetail.viewDealCta(primaryListing.marketplaceName)}
                </a>
                <p className="mt-2 text-xs text-ink-400">{dictionary.footer.priceDisclaimer}</p>
              </div>
            ) : null}

            {lowestActiveListing ? (
              <div className="mt-4">
                <PriceAlertTrigger
                  productId={product.id}
                  currentPrice={lowestActiveListing.currentPrice}
                  siteName={siteConfig.name}
                  dictionary={dictionary.priceAlert}
                  deliveryConfigured={isPriceAlertDeliveryConfigured()}
                  turnstileSiteKey={getTurnstileSiteKey()}
                />
              </div>
            ) : null}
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
