/**
 * Public reads for the product page (/products/[slug]).
 *
 * Uses the browser/public-safe `supabase` client (the publishable key), never
 * `supabaseAdmin` — every query here is constrained by the same Row Level
 * Security a visitor's own browser would be subject to. In particular,
 * embedded `deals` rows are restricted by the same public policy used
 * elsewhere (status = 'active' AND within its start/expiry window; see
 * supabase/migrations/0002_platform_foundation.sql and
 * src/lib/deals/public-deals.ts) — the explicit `.eq("listings.deals.status",
 * "active")` below is not there to work around RLS, it is there so this
 * query reads correctly on its own.
 *
 * This deliberately does NOT import src/pricing/repository.ts or
 * src/pricing/service.ts — both depend on `supabaseAdmin`. Price history for
 * this page is read here, publicly, and handed to the pure
 * calculatePriceAnalytics() by the page itself.
 *
 * Never throws: every exported function catches its own failures, logs a
 * safe server-side diagnostic, and returns a `status: "error"` result.
 */

import { readSnapshot } from "@/intelligence/snapshot";
import { supabase } from "@/lib/supabase";
import type { MarketBenchmarkResult } from "@/shopee/market/benchmark";
import { computeShopeeVsMarketComparison } from "@/shopee/market/comparison";

import { toSitemapProductEntries, type SitemapProductEntry } from "./sitemap";
import type {
  PublicMarketBenchmark,
  PublicMarketBenchmarkObservation,
  PublicPriceHistoryResult,
  PublicProduct,
  PublicProductActiveDeal,
  PublicProductListing,
  PublicProductResult,
} from "./types";

function toNumber(value: unknown): number {
  return Number(value);
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * `deals` is embedded without `!inner`: a listing with no currently active
 * deal must still appear (with an empty `deals` array), not be excluded.
 * `marketplace` uses `!inner` because `listings.marketplace_id` is NOT NULL —
 * mirrors the same defensive-but-guaranteed pattern as
 * src/lib/deals/public-deals.ts. `merchant` stays a plain embed because
 * `listings.merchant_id` is nullable.
 */
// Deliberately does NOT select product_url/affiliate_url: the product page's
// CTAs link to /go/{listingId} (src/app/go/[listingId]/route.ts), which
// re-resolves the destination itself via a trusted, server-only lookup
// rather than trusting a value handed back through this public view model.
//
// Exported so src/lib/products/public-product-search.ts (the /search query
// layer) can fetch full product+listings+deal detail for a candidate set of
// product ids using this EXACT same shape, rather than maintaining a second,
// slightly-different select string and mapper.
export const PRODUCT_SELECT = `
  id,
  slug,
  name,
  brand,
  description,
  image_url,
  created_at,
  category:categories ( name, slug ),
  listings:listings (
    id,
    external_variant_id,
    title,
    current_price,
    original_price,
    currency,
    image_url,
    rating,
    review_count,
    stock_status,
    last_seen_at,
    marketplace:marketplaces!inner ( name, slug ),
    merchant:merchants ( name ),
    deals ( id, score, current_price, reference_price, savings_amount, discount_percent, detected_at, reason )
  )
`;

interface RawDealRow {
  id: string;
  score: number | string;
  current_price: number | string;
  reference_price: number | string | null;
  savings_amount: number | string | null;
  discount_percent: number | string | null;
  detected_at: string;
  /**
   * Opaque JSONB — see deals.reason's own doc (src/shopee/deal-write.ts).
   * Only Shopee-manual deals ever carry a `marketBenchmark`; every other
   * deal's reason simply won't parse into one (see parseMarketBenchmark
   * below), which is expected, not an error.
   *
   * `deals.last_evaluated_at` is deliberately NOT selected here (production
   * semantic fix: "Separate SHOPEE/DEAL LAST EVALUATED from MARKET
   * BENCHMARK LAST VERIFIED... never substitute last_evaluated_at") — it
   * can be touched by a cheap Shopee price recheck that skips the market
   * benchmark entirely, so it is not a truthful "when was the market
   * comparison last verified" signal. The public page reads
   * `reason.marketBenchmarkVerifiedAt` instead — see extractMarketVerifiedAt.
   */
  reason: unknown;
}

interface RawListingRow {
  id: string;
  external_variant_id: string;
  title: string;
  current_price: number | string;
  original_price: number | string | null;
  currency: string;
  image_url: string | null;
  rating: number | string | null;
  review_count: number | null;
  stock_status: string | null;
  last_seen_at: string;
  marketplace: { name: string; slug: string } | null;
  merchant: { name: string } | null;
  deals: RawDealRow[] | null;
}

export interface RawProductRow {
  id: string;
  slug: string;
  name: string;
  brand: string | null;
  description: string | null;
  image_url: string | null;
  created_at: string;
  category: { name: string; slug: string } | null;
  listings: RawListingRow[] | null;
}

interface RawMarketBenchmarkObservation {
  merchantName?: unknown;
  price?: unknown;
  url?: unknown;
  observedAt?: unknown;
  identityConfidence?: unknown;
}

function parseObservation(raw: unknown): PublicMarketBenchmarkObservation | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }

  const observation = raw as RawMarketBenchmarkObservation;
  const price = toNullableNumber(observation.price);

  // A source URL is required upstream too (computeMarketBenchmark's own
  // "no URL = cannot be used" rule) — an observation missing one here is
  // malformed data, not a legitimate zero-evidence state; dropped rather
  // than shown with a broken/missing "View source" link.
  if (typeof observation.merchantName !== "string" || price === null || typeof observation.url !== "string" || observation.url.trim().length === 0) {
    return null;
  }

  return {
    merchantName: observation.merchantName,
    price,
    url: observation.url,
    observedAt: typeof observation.observedAt === "string" ? observation.observedAt : null,
    identityConfidence: typeof observation.identityConfidence === "string" ? observation.identityConfidence : "UNKNOWN",
  };
}

/**
 * Defensively parses `deals.reason.marketBenchmark` (see deal-write.ts's own
 * doc for the exact shape a Shopee-manual deal writes) into a public view
 * model — returning null for anything else: a non-Shopee deal's `reason`
 * (a completely different shape), an older Shopee deal predating this
 * evidence, or any malformed/partial JSONB. Never throws, never fabricates
 * a field that isn't genuinely present — this is READING already-stored
 * evidence, never a live re-computation of it.
 *
 * `realSavings`/`realDiscountPercent` (vs `medianRetailPrice`) and the
 * vsRrp/vsLowestRetail figures are derived here via
 * computeShopeeVsMarketComparison — the SAME canonical arithmetic
 * src/shopee/analyze.ts already uses, reused verbatim rather than
 * reimplemented, using only already-stored benchmark figures plus the
 * listing's own already-selected current/original price (never a live
 * lookup).
 */
export function parseMarketBenchmark(
  reason: unknown,
  currentPrice: number,
  originalPrice: number | null
): PublicMarketBenchmark | null {
  if (typeof reason !== "object" || reason === null) {
    return null;
  }

  const raw = (reason as { marketBenchmark?: unknown }).marketBenchmark;

  if (typeof raw !== "object" || raw === null) {
    return null;
  }

  const benchmark = raw as Record<string, unknown>;
  const observationsRaw = Array.isArray(benchmark.observations) ? benchmark.observations : [];
  const observations = observationsRaw
    .map(parseObservation)
    .filter((observation): observation is PublicMarketBenchmarkObservation => observation !== null);

  const officialRrp = toNullableNumber(benchmark.officialRrp);
  const medianRetailPrice = toNullableNumber(benchmark.medianRetailPrice);
  const lowestRetailPrice = toNullableNumber(benchmark.lowestRetailPrice);
  const officialRrpUrl = typeof benchmark.officialRrpUrl === "string" ? benchmark.officialRrpUrl : null;
  const confidence = typeof benchmark.confidence === "string" ? benchmark.confidence : "LOW";
  const retailerCount = typeof benchmark.retailerCount === "number" ? benchmark.retailerCount : observations.length;

  // No usable evidence at all — never render an empty comparison (task:
  // "must NOT render an empty comparison table when no evidence exists").
  if (observations.length === 0 && officialRrp === null && medianRetailPrice === null) {
    return null;
  }

  const benchmarkForComparison: MarketBenchmarkResult = {
    status: "ok",
    officialRrp,
    officialRrpUrl,
    medianRetailPrice,
    lowestRetailPrice,
    retailerCount,
    confidence: confidence as MarketBenchmarkResult["confidence"],
    observations: [],
  };

  const comparison = computeShopeeVsMarketComparison({ sellerOriginalPrice: originalPrice, shopeePrice: currentPrice }, benchmarkForComparison);

  return {
    officialRrp,
    officialRrpUrl,
    medianRetailPrice,
    lowestRetailPrice,
    retailerCount,
    confidence,
    observations,
    realSavings: comparison.realSavings,
    realDiscountPercent: comparison.realDiscountPercent,
    vsRrpSavings: comparison.vsRrpSavings,
    vsRrpDiscountPercent: comparison.vsRrpDiscountPercent,
    vsLowestRetailSavings: comparison.vsLowestRetailSavings,
    vsLowestRetailDiscountPercent: comparison.vsLowestRetailDiscountPercent,
  };
}

/**
 * Reads `deals.reason.marketEvidenceType` — the ONLY signal that says
 * whether `reference_price`/`savings_amount`/`discount_percent` were
 * computed against the independent Malaysia retail median or Shopee's own
 * seller-declared original price (task: "Never label market median as
 * 'Before this'"). Never throws; anything else (absent, malformed, a
 * non-Shopee deal's differently-shaped reason) maps to `null` — the display
 * layer treats `null` the same as the legacy RETAILER_REFERENCE shape.
 */
function extractMarketEvidenceType(reason: unknown): "MALAYSIA_RETAIL_BENCHMARK" | "RETAILER_REFERENCE" | "CHEAPSKIT_PRICE_HISTORY" | null {
  if (typeof reason !== "object" || reason === null) {
    return null;
  }

  const value = (reason as { marketEvidenceType?: unknown }).marketEvidenceType;

  return value === "MALAYSIA_RETAIL_BENCHMARK" || value === "RETAILER_REFERENCE" || value === "CHEAPSKIT_PRICE_HISTORY" ? value : null;
}

/**
 * The ONLY timestamp the public product page may show as "Compared as of"
 * (production semantic fix: "Separate SHOPEE/DEAL LAST EVALUATED from
 * MARKET BENCHMARK LAST VERIFIED... never substitute last_evaluated_at").
 *
 * Prefers the explicit `reason.marketBenchmarkVerifiedAt` marker — set by
 * upsertManualShopeeDeal ONLY on a genuine successful benchmark
 * recomputation (see deal-write.ts's own doc), never by a cheap Shopee
 * price recheck. Falls back to the MOST RECENT `observedAt` among the
 * deal's own already-parsed retail observations for a legacy deal that
 * predates this marker but still carries genuine evidence (task section 6:
 * "derive the best truthful date from stored retail observations'
 * observedAt values"). Returns `null` when neither exists — the component
 * must then show no fabricated date at all, never a guess.
 */
function extractMarketVerifiedAt(reason: unknown, observations: PublicMarketBenchmarkObservation[]): string | null {
  if (typeof reason === "object" && reason !== null) {
    const value = (reason as { marketBenchmarkVerifiedAt?: unknown }).marketBenchmarkVerifiedAt;

    if (typeof value === "string") {
      return value;
    }
  }

  const observedDates = observations.map((observation) => observation.observedAt).filter((value): value is string => value !== null);

  if (observedDates.length === 0) {
    return null;
  }

  return observedDates.reduce((latest, current) => (new Date(current).getTime() > new Date(latest).getTime() ? current : latest));
}

function mapDeal(deal: RawDealRow, currentPrice: number, originalPrice: number | null): PublicProductActiveDeal {
  const marketBenchmark = parseMarketBenchmark(deal.reason, currentPrice, originalPrice);

  return {
    dealId: deal.id,
    // Defensive fallback only: the deal engine always populates these
    // together for a qualifying deal (src/deals/repository.ts).
    referencePrice: toNumber(deal.reference_price ?? deal.current_price),
    savingsAmount: toNumber(deal.savings_amount ?? 0),
    discountPercent: toNumber(deal.discount_percent ?? 0),
    score: toNumber(deal.score),
    detectedAt: deal.detected_at,
    marketBenchmark,
    marketEvidenceType: extractMarketEvidenceType(deal.reason),
    priceIntelligence: readSnapshot(deal.reason),
    marketVerifiedAt: extractMarketVerifiedAt(deal.reason, marketBenchmark?.observations ?? []),
  };
}

/**
 * Maps one raw listing row, or null when its marketplace didn't resolve —
 * `!inner` above should make that impossible, but this is public traffic:
 * skip the row rather than crash the page on a shape surprise.
 *
 * `deals` arrives as an array only because PostgREST models the relationship
 * as to-many; at most one element is actually possible here, since the
 * public RLS policy on `deals` only ever exposes currently-active rows and
 * `deals_one_active_per_listing` (migration 0002) allows at most one active
 * deal per listing.
 */
function mapListing(listing: RawListingRow): PublicProductListing | null {
  if (!listing.marketplace) {
    return null;
  }

  const currentPrice = toNumber(listing.current_price);
  const originalPrice = toNullableNumber(listing.original_price);
  const activeDeal =
    listing.deals && listing.deals.length > 0 ? mapDeal(listing.deals[0], currentPrice, originalPrice) : null;

  return {
    listingId: listing.id,
    marketplaceName: listing.marketplace.name,
    marketplaceSlug: listing.marketplace.slug,
    merchantName: listing.merchant?.name ?? null,
    externalVariantId: listing.external_variant_id,
    title: listing.title,
    currentPrice,
    originalPrice,
    currency: listing.currency,
    imageUrl: listing.image_url,
    rating: toNullableNumber(listing.rating),
    reviewCount: toNullableNumber(listing.review_count),
    stockStatus: listing.stock_status,
    lastSeenAt: listing.last_seen_at,
    activeDeal,
  };
}

export function mapProduct(row: RawProductRow): PublicProduct {
  const listings = (row.listings ?? [])
    .map(mapListing)
    .filter((listing): listing is PublicProductListing => listing !== null);

  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    brand: row.brand,
    description: row.description,
    imageUrl: row.image_url,
    createdAt: row.created_at,
    categoryName: row.category?.name ?? null,
    categorySlug: row.category?.slug ?? null,
    listings,
  };
}

/**
 * The product page's main query: one canonical product by its permanent,
 * unique slug, plus every currently active listing and (per listing) its
 * currently active deal, if any.
 *
 * A product with zero active listings still resolves `status: "ok"` with an
 * empty `listings` array — that is a normal state the page renders
 * gracefully, not a "not found".
 */
export async function getPublicProductBySlug(
  slug: string
): Promise<PublicProductResult> {
  try {
    const { data, error } = await supabase
      .from("products")
      .select(PRODUCT_SELECT)
      .eq("slug", slug)
      // Admin product lifecycle (Hide/Archive) — a hidden/archived product
      // behaves as not_found to a public visitor, the same as a slug that
      // never existed. See migration 0025_product_lifecycle_status.sql.
      .eq("status", "active")
      .eq("listings.is_active", true)
      .eq("listings.deals.status", "active")
      .maybeSingle();

    if (error) {
      console.error("[public-product] product query failed:", error.message);

      return { status: "error" };
    }

    if (!data) {
      return { status: "not_found" };
    }

    return { status: "ok", product: mapProduct(data as unknown as RawProductRow) };
  } catch (error) {
    console.error("[public-product] product query threw:", error);

    return { status: "error" };
  }
}

/** Bounded for the current MVP scale — see the module doc on src/app/sitemap.ts for the partitioning note if this ever needs to grow past Google's 50,000-URL-per-sitemap limit. */
const SITEMAP_PRODUCT_LIMIT = 5000;

/**
 * Sitemap candidates for /sitemap.xml (src/app/sitemap.ts): every product
 * with a public canonical route (`slug IS NOT NULL`) that currently has at
 * least one active listing. `listings!inner` both enforces "at least one
 * active listing" AND is what makes `updated_at` available for
 * `lastModified` — same `!inner`-for-a-required-relationship convention as
 * PRODUCT_SELECT above. A product with a slug but zero active listings is
 * still technically reachable (getPublicProductBySlug resolves it with an
 * empty `listings` array) but is deliberately excluded here: an empty
 * product page has nothing current worth indexing, and no active listing
 * means no reliable "last changed" timestamp to report either.
 *
 * Never throws: returns an empty array on any failure, same as this
 * module's other exports — a sitemap query failing must degrade to "fewer
 * URLs this crawl" rather than break the whole route.
 */
export async function getPublicProductSitemapEntries(): Promise<SitemapProductEntry[]> {
  try {
    const { data, error } = await supabase
      .from("products")
      .select("slug, created_at, listings:listings!inner ( updated_at )")
      .not("slug", "is", null)
      // Admin product lifecycle (Hide/Archive) — never indexed.
      .eq("status", "active")
      .eq("listings.is_active", true)
      .limit(SITEMAP_PRODUCT_LIMIT);

    if (error) {
      console.error("[public-product] sitemap query failed:", error.message);

      return [];
    }

    const rows = (data ?? []) as unknown as Array<{
      slug: string | null;
      created_at: string;
      listings: Array<{ updated_at: string }>;
    }>;

    return toSitemapProductEntries(
      rows.map((row) => ({
        slug: row.slug,
        createdAt: row.created_at,
        activeListingUpdatedAts: row.listings.map((listing) => listing.updated_at),
      }))
    );
  } catch (error) {
    console.error("[public-product] sitemap query threw:", error);

    return [];
  }
}

/**
 * The FULL price history for one listing, ordered oldest first — exactly the
 * shape `calculatePriceAnalytics` (src/pricing/analytics.ts) expects.
 *
 * Deliberately independent of src/pricing/repository.ts, which reads through
 * `supabaseAdmin` and is off-limits for this public page.
 */
export async function getPublicListingPriceHistory(
  listingId: string
): Promise<PublicPriceHistoryResult> {
  try {
    const { data, error } = await supabase
      .from("price_history")
      .select("id, price, observed_at")
      .eq("listing_id", listingId)
      .order("observed_at", { ascending: true })
      .order("id", { ascending: true });

    if (error) {
      console.error("[public-product] price history query failed:", error.message);

      return { status: "error" };
    }

    const rows = (data ?? []) as Array<{
      id: number;
      price: number | string;
      observed_at: string;
    }>;

    return {
      status: "ok",
      observations: rows.map((row) => ({
        id: row.id,
        price: toNumber(row.price),
        observedAt: row.observed_at,
      })),
    };
  } catch (error) {
    console.error("[public-product] price history query threw:", error);

    return { status: "error" };
  }
}
