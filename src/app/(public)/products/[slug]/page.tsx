import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { cache } from "react";

import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
import { MarketComparisonSection } from "@/components/products/MarketComparisonSection";
import { PriceIntelligenceSection } from "@/components/products/PriceIntelligenceSection";
import { PriceHistoryChart } from "@/components/products/PriceHistoryChart";
import { ProductListingsTable } from "@/components/products/ProductListingsTable";
import { ProductPriceHistoryTable } from "@/components/products/ProductPriceHistoryTable";
import { ProductPricePanel } from "@/components/products/ProductPricePanel";
import { ProductSearchCard } from "@/components/products/ProductSearchCard";
import { PriceAlertTrigger } from "@/components/products/PriceAlertTrigger";
import { buttonClasses } from "@/components/ui/Button";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { Container } from "@/components/ui/Container";
import { DealImage } from "@/components/ui/DealImage";
import { GenericCategoryIcon } from "@/components/ui/GenericCategoryIcon";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { isKnownCategorySlug } from "@/config/categories";
import { realMarketplaces } from "@/config/marketplaces";
import { siteConfig } from "@/config/site";
import { getDictionary } from "@/i18n/get-dictionary";
import type { Dictionary } from "@/i18n/get-dictionary";
import { buildGoHref, type GoHrefAttribution } from "@/lib/go/build-go-href";
import { formatTimeAgo } from "@/lib/format";
import { getPriceIntelligenceLabel } from "@/lib/products/labels";
import { buildPriceHistoryRows } from "@/lib/products/price-history-view";
import { getPublicProductsPage } from "@/lib/products/public-product-catalog";
import {
  getPublicListingPriceHistory,
  getPublicProductBySlug,
} from "@/lib/products/public-product";
import { selectRelatedProducts } from "@/lib/products/related";
import { selectPrimaryListing, selectProductImageCandidates } from "@/lib/products/selection";
import { selectLowestActiveListingPrice } from "@/alerts/lowest-price";
import { isPriceAlertDeliveryConfigured } from "@/alerts/delivery-config";
import { getTurnstileSiteKey } from "@/security/turnstile/config";
import type { ProductSearchResultItem, PublicProduct, PublicProductListing } from "@/lib/products/types";
import { withPublicPerfLog } from "@/lib/perf/public-perf-log";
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
const loadProduct = cache((slug: string) => withPublicPerfLog("/products/[slug]", "product_query", () => getPublicProductBySlug(slug)));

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

/**
 * Task section 5's own "so manual social posting can still be attributed":
 * reads whatever `src`/`campaign` the incoming request itself carried (set
 * by src/social/destination.ts on a generated campaign link) and forwards
 * them, unvalidated, into every /go link this page renders
 * (buildGoHref) — the actual allowlisting/validation happens once, at the
 * real write boundary (/go/[listingId]/route.ts's sanitizeSource), so
 * there is no second place this logic could drift out of sync.
 */
function readGoAttribution(searchParams: Record<string, string | string[] | undefined>): GoHrefAttribution {
  const src = searchParams.src;
  const campaign = searchParams.campaign;

  return {
    src: typeof src === "string" ? src : null,
    campaign: typeof campaign === "string" ? campaign : null,
  };
}

export default async function ProductPage(props: PageProps<"/products/[slug]">) {
  const [{ slug }, rawSearchParams] = await Promise.all([props.params, props.searchParams]);
  const [result, { dictionary, locale }] = await Promise.all([loadProduct(slug), getDictionary()]);
  const attribution = readGoAttribution(rawSearchParams);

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
        <PriceIntelligenceSection snapshot={primaryListing.activeDeal?.priceIntelligence} />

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

  // Related Products / current alternatives (UX pass, section 4:
  // category-first randomization): every item here already has its own
  // currently-active deal (getPublicProductsPage's own deal-first
  // eligibility, public-product-catalog.ts, including the existing
  // active/hidden/archived product-status gate) — this is exactly the "show
  // current alternatives where available" behavior for when THIS product's
  // own deal has expired, and ordinary internal-linking otherwise. Both
  // pools are fetched concurrently (never a second, sequential round trip
  // gated on "was the same-category pool insufficient") — each is already
  // bounded to CATALOG_PAGE_SIZE (24) by getPublicProductsPage itself, and
  // selectRelatedProducts shuffles/bounds in application code from there,
  // never an expensive `ORDER BY random()` query.
  const [sameCategoryResult, fallbackResult] = await withPublicPerfLog("/products/[slug]", "related_products_query", () =>
    Promise.all([
      product.categorySlug
        ? getPublicProductsPage({ categorySlug: product.categorySlug, sort: "best-deal", page: 1 })
        : Promise.resolve({ status: "ok" as const, items: [], page: 1, pageSize: 0, total: 0, totalPages: 1 }),
      getPublicProductsPage({ sort: "best-deal", page: 1 }),
    ])
  );

  const relatedProducts: ProductSearchResultItem[] = selectRelatedProducts(
    sameCategoryResult.status === "ok" ? sameCategoryResult.items : [],
    fallbackResult.status === "ok" ? fallbackResult.items : [],
    product.id,
    product.categorySlug
  );

  // The primary listing's marketplace, when it's one of Cheapskit's own
  // real marketplace landing pages (never "other" — see
  // /marketplace/[slug]'s own findMarketplace, which 404s for anything not
  // in realMarketplaces) — the same guard style as isKnownCategorySlug just
  // above.
  const primaryListingMarketplace = primaryListing
    ? realMarketplaces.find((marketplace) => marketplace.id === primaryListing.marketplaceSlug)
    : undefined;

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
        {/* Visible breadcrumb nav (SEO/organic-discovery readiness task, section 7) — mirrors buildProductBreadcrumbSchema's own structure exactly, so the visible trail and the JSON-LD BreadcrumbList never disagree. */}
        <nav aria-label="Breadcrumb" className="mb-4 flex flex-wrap items-center gap-1 text-xs text-ink-500">
          <Link href="/" className="hover:text-brand-600">
            {dictionary.productDetail.breadcrumbHome}
          </Link>
          {product.categoryName && isKnownCategorySlug(product.categorySlug) ? (
            <>
              <span aria-hidden="true">/</span>
              <Link href={`/category/${product.categorySlug}`} className="hover:text-brand-600">
                {product.categoryName}
              </Link>
            </>
          ) : null}
          <span aria-hidden="true">/</span>
          <span className="truncate text-ink-700" aria-current="page">
            {product.name}
          </span>
        </nav>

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
                  href={buildGoHref(primaryListing.listingId, "product-page-hero", attribution)}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className={buttonClasses("primary", "lg", "w-full sm:w-auto")}
                >
                  {dictionary.productDetail.viewDealCta(primaryListing.marketplaceName)}
                </a>
                <p className="mt-2 text-xs text-ink-400">{dictionary.footer.priceDisclaimer}</p>

                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-400">
                  {/* Internal link to the marketplace's own landing page (SEO/organic-discovery readiness task, section 9: "Product -> ... marketplace"). Guarded the same way the category link above is — never links to "other", which has no real /marketplace page. */}
                  {primaryListingMarketplace ? (
                    <Link href={`/marketplace/${primaryListingMarketplace.id}`} className="font-semibold text-brand-600 hover:text-brand-700">
                      {dictionary.productDetail.visitMarketplaceCta(primaryListingMarketplace.label)}
                    </Link>
                  ) : null}
                  {/* Freshness wording (task section 7) — the listing's own real last_seen_at, never fabricated. */}
                  <span>{dictionary.productDetail.freshnessLabel(formatTimeAgo(primaryListing.lastSeenAt, locale))}</span>
                </div>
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
            <ProductListingsTable listings={product.listings} dictionary={dictionary} attribution={attribution} />
          </div>
        ) : null}

        {relatedProducts.length > 0 ? (
          <div className="mt-10">
            <SectionHeading title={dictionary.productDetail.relatedProductsHeading} />
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {relatedProducts.map((item) => (
                <ProductSearchCard key={item.productId} item={item} dictionary={dictionary} />
              ))}
            </div>
          </div>
        ) : null}
      </Container>
    </section>
  );
}
