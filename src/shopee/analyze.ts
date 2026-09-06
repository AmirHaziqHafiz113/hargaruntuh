/**
 * analyzeShopeeAffiliateLink — the one entry point for the manual Shopee
 * affiliate-link intake flow (Admin -> paste link -> Analyse Deal).
 *
 * Deliberately NOT the website Retailer Scout/watcher pipeline
 * (src/watcher/, src/operations/retailers/, src/deals/website-*.ts) —
 * those stay completely untouched. This is a much simpler, one-shot flow:
 *
 *   resolve link -> fetch product page -> extract facts (never faked)
 *   -> deterministic factual qualification (reused from the existing
 *      pre-AI screen, src/watcher/deal-filter.ts)
 *   -> DealJudge (reused, src/ai/deal-judge/deepseek-judge.ts)
 *   -> STRONG_DEAL only -> persist listing/deal through the EXISTING
 *      ingestion + deal repositories, management_source = 'manual'
 *
 * "CODE HANDLES FACTS, AI HANDLES MEANING" — the same principle the website
 * pipeline already follows: every price/discount number here is computed
 * deterministically before AI ever sees it; AI only judges commercial
 * worth, never re-derives a price.
 */

import "server-only";

import { getAiDealJudgeMinScore } from "@/ai/deal-judge/config";
import { createDeepSeekDealJudge } from "@/ai/deal-judge/deepseek-judge";
import { persistNormalizedListingObservation } from "@/ingestion/observe-listing";
import { loadMarketplaceIds } from "@/ingestion/repository";
import { DEFAULT_VARIANT_ID, type NormalizedListing } from "@/ingestion/types";
import { passesCheapDealFilter, type DealFilterRejectionReason } from "@/watcher/deal-filter";
import type { DealJudge, DealJudgeInput } from "@/watcher/types";

import { findExistingDeal, loadExistingShopeeDealSnapshot, upsertManualShopeeDeal } from "./deal-write";
import { extractShopeeProductFacts } from "./extract-product-facts";
import type { BoundedFetchResult } from "./http";
import { resolveShopeeAffiliateLink } from "./resolve-link";
import type { AnalyzeShopeeLinkResult, ShopeeManualFacts, ShopeeNotADealResult } from "./types";

const SHOPEE_MARKETPLACE_SLUG = "shopee";
const SHOPEE_DEFAULT_CURRENCY = "MYR";
const SHOPEE_RETAILER_SOURCE_ID = "shopee-manual-affiliate";

/**
 * Matches deepseek-judge.ts's own AI_UNAVAILABLE_VERDICT text exactly (not
 * exported, so matched here rather than duplicating its construction) —
 * the only observable signal the shared DealJudge interface exposes for
 * "the AI call itself never happened", as opposed to a genuine WATCH
 * verdict. See that module's own doc for why WATCH/score 0 is its
 * deliberately conservative default for both cases.
 */
const AI_UNAVAILABLE_REASON_PREFIX = "AI Deal Judge unavailable";

export interface AnalyzeShopeeLinkOptions {
  /** Overridable for tests — see resolve-link.ts. Defaults to a real bounded HTTPS fetch. */
  fetcher?: (url: string) => Promise<BoundedFetchResult>;
  /** Overridable for tests. Defaults to createDeepSeekDealJudge(). */
  judge?: DealJudge;
}

function mapRejectionReason(reason: DealFilterRejectionReason): ShopeeNotADealResult["reason"] {
  switch (reason) {
    case "UNAVAILABLE":
      return "UNAVAILABLE";
    case "NO_CURRENT_PRICE":
      return "NO_CURRENT_PRICE";
    case "NO_REFERENCE_OR_PREVIOUS_PRICE":
      return "NO_REFERENCE_PRICE";
    case "CURRENT_NOT_BELOW_REFERENCE":
      return "PRICE_NOT_LOWER";
    case "BELOW_THRESHOLD":
      return "BELOW_THRESHOLD";
  }
}

export async function analyzeShopeeAffiliateLink(
  affiliateUrl: string,
  options: AnalyzeShopeeLinkOptions = {}
): Promise<AnalyzeShopeeLinkResult> {
  const resolution = await resolveShopeeAffiliateLink(affiliateUrl, { fetcher: options.fetcher });

  if (resolution.status === "INVALID_URL") {
    return { status: "INVALID_URL", reason: "That doesn't look like a valid URL." };
  }

  if (resolution.status === "NOT_SHOPEE") {
    return { status: "NOT_SHOPEE", reason: "That link does not resolve to a Shopee product page." };
  }

  if (resolution.status === "RESOLUTION_FAILED") {
    return { status: "RESOLUTION_FAILED", reason: resolution.reason, diagnostic: resolution.diagnostic };
  }

  const extracted = extractShopeeProductFacts(resolution.html);

  if (!extracted.title || extracted.currentPrice === null) {
    return {
      status: "NEEDS_PRODUCT_DATA",
      reason: !extracted.title
        ? "Could not read the product title from the Shopee page."
        : "Could not read a reliable current price from the Shopee page — Shopee's product pages are client-rendered and may not expose price data to a plain fetch.",
    };
  }

  // Narrowed once, right after the guard above proved it non-null — every
  // downstream use (NormalizedListing.currentPrice, DealJudgeInput.currentPrice)
  // requires a real `number`, never `number | null`.
  const currentPrice = extracted.currentPrice;

  // The admin's pasted URL is the monetization URL — preserved verbatim,
  // never reconstructed from the resolved/canonical URL (task section 3).
  const facts: ShopeeManualFacts = {
    marketplace: "shopee",
    itemId: resolution.itemId,
    shopId: resolution.shopId,
    title: extracted.title,
    canonicalUrl: resolution.finalUrl,
    affiliateUrl: affiliateUrl.trim(),
    imageUrl: extracted.imageUrl,
    currentPrice,
    referencePrice: extracted.referencePrice,
    currency: extracted.currency ?? SHOPEE_DEFAULT_CURRENCY,
    availability: extracted.availability,
    shopName: extracted.shopName,
  };

  const filterResult = passesCheapDealFilter({
    currentPrice,
    referencePrice: facts.referencePrice,
    availability: facts.availability,
  });

  if (!filterResult.passes) {
    return { status: "NOT_A_DEAL", reason: mapRejectionReason(filterResult.reason as DealFilterRejectionReason), facts };
  }

  // filterResult.passes guarantees both numbers below are real, positive,
  // and currentPrice < referencePrice — see deal-filter.ts's own contract.
  const discountPercent = filterResult.discountPercent as number;
  const savingsAmount = filterResult.savingsAmount as number;
  const referencePrice = facts.referencePrice as number;

  const marketplaceIds = await loadMarketplaceIds();
  const marketplaceId = marketplaceIds.get(SHOPEE_MARKETPLACE_SLUG);

  if (marketplaceId === undefined) {
    return { status: "RESOLUTION_FAILED", reason: "The Shopee marketplace is not configured in this environment." };
  }

  // Cheap idempotency check: if the SAME facts already produced an active
  // manual deal, skip re-running AI and re-writing identical rows (task
  // item C: "Same Shopee product analysed twice -> no duplicate deal").
  const snapshot = await loadExistingShopeeDealSnapshot(marketplaceId, facts.itemId, DEFAULT_VARIANT_ID);

  if (
    snapshot?.dealId &&
    snapshot.dealStatus === "active" &&
    snapshot.currentPrice === currentPrice &&
    snapshot.referencePrice === referencePrice
  ) {
    return {
      status: "ALREADY_EXISTS",
      facts,
      discountPercent,
      savingsAmount,
      score: 0,
      verdictReason: "This exact Shopee deal is already active in Deals Worth Publishing.",
      dealId: snapshot.dealId,
      listingId: snapshot.listingId,
    };
  }

  const listing: NormalizedListing = {
    marketplaceSlug: SHOPEE_MARKETPLACE_SLUG,
    externalProductId: facts.itemId,
    externalMerchantId: facts.shopId,
    title: facts.title,
    merchantName: facts.shopName ?? `Shopee Shop ${facts.shopId}`,
    currentPrice,
    originalPrice: facts.referencePrice ?? undefined,
    currency: facts.currency,
    productUrl: facts.canonicalUrl,
    // The admin's original link, preserved verbatim — never the canonical
    // productUrl above (task section 3/8).
    affiliateUrl: facts.affiliateUrl,
    imageUrl: facts.imageUrl ?? undefined,
  };

  const observation = await persistNormalizedListingObservation(listing);

  if (!observation.ok) {
    return { status: "RESOLUTION_FAILED", reason: `Could not save the observed product: ${observation.reason}` };
  }

  const existingDeal = await findExistingDeal(observation.listingId);
  const eventType = existingDeal ? "PRICE_DROP" : "NEW_DEAL";

  const judgeInput: DealJudgeInput = {
    product: {
      externalProductId: facts.itemId,
      title: facts.title,
      productUrl: facts.canonicalUrl,
      brand: null,
    },
    currentPrice,
    referencePrice,
    discountPercent,
    savingsAmount,
    availability: facts.availability,
    retailer: { sourceId: SHOPEE_RETAILER_SOURCE_ID, marketplaceSlug: SHOPEE_MARKETPLACE_SLUG, name: "Shopee Malaysia" },
    provenance: { watchPageUrl: facts.canonicalUrl },
    // This flow only ever reaches here with an admin-supplied affiliate URL.
    affiliateAvailable: true,
    evidenceType: "RETAILER_REFERENCE",
    eventType,
  };

  const judge = options.judge ?? createDeepSeekDealJudge();
  const verdict = await judge.evaluate(judgeInput);

  if (verdict.score === 0 && verdict.reason.startsWith(AI_UNAVAILABLE_REASON_PREFIX)) {
    return { status: "AI_UNAVAILABLE", reason: verdict.reason };
  }

  if (verdict.verdict === "IGNORE") {
    return {
      status: "IGNORE",
      facts,
      discountPercent,
      savingsAmount,
      score: verdict.score,
      verdictReason: verdict.reason,
    };
  }

  const minScore = getAiDealJudgeMinScore();

  if (verdict.verdict === "STRONG_DEAL" && verdict.score >= minScore) {
    const upserted = await upsertManualShopeeDeal(
      {
        listingId: observation.listingId,
        currentPrice,
        referencePrice,
        savingsAmount,
        discountPercent,
        evidenceType: "RETAILER_REFERENCE",
        eventType,
        aiVerdict: verdict.verdict,
        aiScore: verdict.score,
        aiReason: verdict.reason,
      },
      existingDeal
    );

    return {
      status: "STRONG_DEAL",
      facts,
      discountPercent,
      savingsAmount,
      score: verdict.score,
      verdictReason: verdict.reason,
      dealId: upserted.dealId,
      listingId: observation.listingId,
    };
  }

  return {
    status: "WATCH",
    facts,
    discountPercent,
    savingsAmount,
    score: verdict.score,
    verdictReason: verdict.reason,
  };
}
