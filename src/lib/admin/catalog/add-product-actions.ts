"use server";

/**
 * Admin "Add Product" — task Part A section 7, revised per follow-up:
 * "Add Product should be another legitimate ingestion/input method, NOT a
 * second manual catalogue with separate behavior."
 *
 * Source-aware, reusing the EXISTING pipelines verbatim — never a second
 * market-comparison/DealVerifier/DealJudge/deal-write implementation:
 *
 *   marketplaceSlug === "shopee":
 *     resolveShopeeManualFacts(productUrl) -> runShopeeDealPipeline(facts)
 *     — the EXACT SAME functions the dedicated /admin/sources/shopee intake
 *     form calls. This automatically includes every cost-optimization
 *     mechanism already built into that pipeline (cross-batch recent-
 *     analysis reuse, known-retailer-URL reuse before Tavily, DealJudge
 *     fingerprint cache, product-match AI cache) — there is no separate
 *     "admin add" code path for any of that to bypass. The existing
 *     pipeline decides qualifies/doesn't/reuses; this form never
 *     force-publishes.
 *
 *   any other marketplace (a generic retailer/marketplace URL):
 *     Cheapskit's website pipeline (src/deals/website-candidate.ts +
 *     DealVerifier) operates on registered, continuously-crawled "deal hub"
 *     pages (e.g. a retailer's /hot-deals/ listing many products) — it has
 *     no existing entry point that takes one arbitrary admin-supplied
 *     PRODUCT page and evaluates it synchronously. Rather than inventing a
 *     new evaluator (which the task explicitly forbids), this path persists
 *     the factual product/listing through the SAME shared boundary
 *     (persistNormalizedListingObservation) every ingestion path uses, and
 *     honestly reports that automated analysis isn't available for this
 *     source — never fabricating a qualification.
 *
 * A Shopee link whose auto-extraction fails (NEEDS_PRODUCT_DATA/
 * BROWSER_RESOLUTION_REQUIRED/RESOLUTION_FAILED — this plain server-side
 * form has no browser-capture bridge to fall back to) degrades to the SAME
 * factual-only path as an unsupported source, using whatever manual
 * fallback fields the admin provided — never inventing a verified Shopee
 * capture that didn't actually happen.
 */

import { createHash } from "node:crypto";

import { revalidatePath } from "next/cache";

import { persistNormalizedListingObservation } from "@/ingestion/observe-listing";
import type { NormalizedListing } from "@/ingestion/types";
import { requireAdmin } from "@/lib/auth/admin";
import { resolveShopeeManualFacts, runShopeeDealPipeline } from "@/shopee/analyze";
import type { AnalyzeShopeeLinkResult } from "@/shopee/types";

import type { AddProductActionState } from "./add-product-types";

const SHOPEE_MARKETPLACE_SLUG = "shopee";

function readTrimmed(formData: FormData, field: string): string {
  const value = formData.get(field);

  return typeof value === "string" ? value.trim() : "";
}

function readNumber(formData: FormData, field: string): number | null {
  const value = formData.get(field);

  if (typeof value !== "string" || value.trim().length === 0) {
    return null;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * A manual/fallback add has no marketplace-assigned product id to key on —
 * this derives a STABLE one from the canonical product URL (sha256,
 * truncated), so re-submitting the exact same URL later updates the same
 * listing (idempotent) rather than creating a duplicate. Prefixed so it can
 * never collide with a real marketplace-issued id.
 */
function deriveExternalProductId(productUrl: string): string {
  return `manual-${createHash("sha256").update(productUrl).digest("hex").slice(0, 24)}`;
}

interface FactualFallbackInput {
  parsedUrl: URL;
  marketplaceSlug: string;
  title: string;
  currentPrice: number | null;
  referencePrice: number | null;
  imageUrl: string;
  categorySlug: string;
  affiliateUrl: string;
  merchantName: string;
}

/**
 * Factual-only persistence through the SAME shared boundary every ingestion
 * path uses — never opinion-having about `deals` (see observe-listing.ts's
 * own doc). Used both for a genuinely unsupported source and as the
 * fallback when Shopee auto-extraction couldn't complete for this specific
 * link.
 */
async function persistFactualFallback(input: FactualFallbackInput): Promise<AddProductActionState> {
  if (!input.title) {
    return { status: "error", message: "Title is required (automatic extraction did not provide one for this link)." };
  }

  if (input.currentPrice === null || input.currentPrice <= 0) {
    return { status: "error", message: "A valid current price is required (automatic extraction did not provide one for this link)." };
  }

  const listing: NormalizedListing = {
    marketplaceSlug: input.marketplaceSlug,
    externalProductId: deriveExternalProductId(input.parsedUrl.toString()),
    externalMerchantId: input.parsedUrl.hostname,
    title: input.title,
    merchantName: input.merchantName || input.parsedUrl.hostname,
    currentPrice: input.currentPrice,
    currency: "MYR",
    productUrl: input.parsedUrl.toString(),
    ...(input.referencePrice !== null ? { originalPrice: input.referencePrice } : {}),
    ...(input.affiliateUrl ? { affiliateUrl: input.affiliateUrl } : {}),
    ...(input.imageUrl ? { imageUrl: input.imageUrl } : {}),
    ...(input.categorySlug ? { categorySlug: input.categorySlug } : {}),
  };

  const result = await persistNormalizedListingObservation(listing);

  if (!result.ok) {
    return { status: "error", message: `Could not save this product: ${result.reason}` };
  }

  revalidatePath("/admin/products");

  return {
    status: "ok",
    outcome: "analysis_unavailable",
    message: "Stored successfully. Automatic deal analysis unavailable for this source.",
    productId: result.productId,
    listingId: result.listingId,
  };
}

/** Maps the EXISTING Shopee pipeline result vocabulary to this form's state — never a new judgement, purely presentation. */
function mapShopeeResult(result: AnalyzeShopeeLinkResult): AddProductActionState {
  switch (result.status) {
    case "STRONG_DEAL":
      return {
        status: "ok",
        outcome: "qualified_active_deal",
        message: "Added and qualified as active deal.",
        dealId: result.dealId,
        listingId: result.listingId,
      };

    case "ALREADY_EXISTS":
      return result.recentAnalysisReused
        ? {
            status: "ok",
            outcome: "recent_analysis_reused",
            message: "Existing recent analysis reused.",
            dealId: result.dealId,
            listingId: result.listingId,
          }
        : {
            status: "ok",
            outcome: "qualified_active_deal",
            message: "Added — this exact deal is already active.",
            dealId: result.dealId,
            listingId: result.listingId,
          };

    case "WATCH":
    case "IGNORE":
    case "NOT_A_DEAL":
    case "MARKET_BENCHMARK_UNAVAILABLE":
      return { status: "ok", outcome: "not_qualifying", message: "Added, but not currently a qualifying deal." };

    case "AI_UNAVAILABLE":
    case "RESOLUTION_FAILED":
      return {
        status: "ok",
        outcome: "analysis_unavailable",
        message: "Added; automatic analysis unavailable for this source right now.",
      };

    // NEEDS_PRODUCT_DATA / BROWSER_RESOLUTION_REQUIRED / INVALID_URL / NOT_SHOPEE
    // never reach here — the caller falls back to persistFactualFallback
    // for those instead (see addProductAction below), since nothing was
    // persisted by the Shopee side for them.
    default:
      return { status: "ok", outcome: "analysis_unavailable", message: "Added; automatic analysis unavailable for this source right now." };
  }
}

export async function addProductAction(_prevState: AddProductActionState, formData: FormData): Promise<AddProductActionState> {
  await requireAdmin();

  const productUrl = readTrimmed(formData, "productUrl");
  const marketplaceSlug = readTrimmed(formData, "marketplaceSlug");
  const title = readTrimmed(formData, "title");
  const currentPrice = readNumber(formData, "currentPrice");
  const referencePrice = readNumber(formData, "referencePrice");
  const imageUrl = readTrimmed(formData, "imageUrl");
  const categorySlug = readTrimmed(formData, "categorySlug");
  const affiliateUrl = readTrimmed(formData, "affiliateUrl");
  const merchantName = readTrimmed(formData, "merchantName");

  if (!marketplaceSlug) {
    return { status: "error", message: "A retailer/marketplace source is required." };
  }

  let parsedUrl: URL;

  try {
    parsedUrl = new URL(productUrl);
  } catch {
    return { status: "error", message: "A valid product URL is required." };
  }

  if (referencePrice !== null && currentPrice !== null && referencePrice <= currentPrice) {
    return { status: "error", message: "The reference/original price must be higher than the current price, or left blank." };
  }

  const fallbackInput: FactualFallbackInput = {
    parsedUrl,
    marketplaceSlug,
    title,
    currentPrice,
    referencePrice,
    imageUrl,
    categorySlug,
    affiliateUrl,
    merchantName,
  };

  try {
    if (marketplaceSlug === SHOPEE_MARKETPLACE_SLUG) {
      // Never make the admin re-enter title/price that the existing Shopee
      // pipeline can fetch/extract itself — the pasted URL is resolved
      // exactly like the dedicated Shopee intake form does. Manual
      // title/currentPrice fields are read ABOVE only as fallback for the
      // case this resolution fails below.
      const resolved = await resolveShopeeManualFacts(parsedUrl.toString());

      if (resolved.status === "ok") {
        const result = await runShopeeDealPipeline(resolved.facts);

        return mapShopeeResult(result);
      }

      // Auto-extraction couldn't complete for this specific link (no
      // browser-capture bridge available from a plain admin form) — nothing
      // was persisted by the Shopee side. Fall back to factual-only
      // persistence using whatever manual fields the admin supplied, never
      // fabricating a verified Shopee capture that didn't happen.
      return await persistFactualFallback(fallbackInput);
    }

    // No existing single-URL automated analysis pipeline exists for a
    // non-Shopee source (the website pipeline operates on registered,
    // continuously-crawled deal-hub pages, not one-off admin-supplied
    // product URLs) — factual-only persistence, honestly reported.
    return await persistFactualFallback(fallbackInput);
  } catch (error) {
    console.error("[admin-catalog] add product threw unexpectedly:", error);

    return { status: "error", message: "Something went wrong saving this product." };
  }
}
