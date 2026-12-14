/**
 * analyzeShopeeAffiliateLink — the one entry point for the manual Shopee
 * affiliate-link intake flow (Admin -> paste link -> Analyse Deal).
 *
 * Deliberately NOT the website Retailer Scout/watcher pipeline
 * (src/watcher/, src/operations/retailers/, src/deals/website-*.ts) —
 * those stay completely untouched. This is a much simpler, one-shot flow:
 *
 *   resolve link -> fetch product page -> extract facts (never faked)
 *   -> Malaysia retail benchmark qualification (market-qualify.ts, PRIMARY)
 *   -> deterministic factual qualification (reused from the existing
 *      pre-AI screen, src/watcher/deal-filter.ts)
 *   -> DealJudge (Shopee-market-aware, src/shopee/market-deal-judge.ts)
 *   -> STRONG_DEAL only -> persist listing/deal through the EXISTING
 *      ingestion + deal repositories, management_source = 'manual'
 *
 * "CODE HANDLES FACTS, AI HANDLES MEANING" — the same principle the website
 * pipeline already follows: every price/discount number here is computed
 * deterministically before AI ever sees it; AI only judges commercial
 * worth, never re-derives a price.
 *
 * -----------------------------------------------------------------------------
 * Malaysia retail benchmark is PRIMARY (task: "STOP trying to make
 * Shopee's Product Discount / Original Price popup a required source of
 * truth")
 * -----------------------------------------------------------------------------
 * Deal qualification is decided against `qualifyShopeeDealAgainstMarket`'s
 * result (market-qualify.ts), computed ONCE, BEFORE the deterministic
 * filter: the credible Malaysia retail median, when available, is what the
 * filter qualifies against — never Shopee's own seller-claimed reference
 * price, which is now optional, secondary "Shopee-listed reference"
 * context only, used as a qualification fallback ONLY when no retail
 * benchmark could be computed at all.
 *
 * -----------------------------------------------------------------------------
 * Shared deal pipeline (runShopeeDealPipeline)
 * -----------------------------------------------------------------------------
 * Everything from qualification onward is exported as `runShopeeDealPipeline`
 * so a SECOND way of obtaining `ShopeeManualFacts` — the browser-capture
 * bridge (analyze-captured.ts), for when server-side extraction returns
 * NEEDS_PRODUCT_DATA — reuses the exact same filter/judge/deal-write logic
 * rather than a second implementation. That module is responsible for its
 * OWN identity re-verification before ever calling this function; this
 * function itself has no idea whether facts came from a server-side fetch
 * or a browser capture.
 */

import "server-only";

import { getAiDealJudgeMinScore } from "@/ai/deal-judge/config";
import { classifyProductTitleCategory } from "@/ingestion/category-resolver";
import { persistNormalizedListingObservation } from "@/ingestion/observe-listing";
import { loadMarketplaceIds } from "@/ingestion/repository";
import { DEFAULT_VARIANT_ID, type NormalizedListing } from "@/ingestion/types";
import type { ManagementSource } from "@/deals/types";
import { autoQueueSocialCandidatesForActivatedDeals } from "@/social/automation/queue-service";
import { passesCheapDealFilter, type DealFilterRejectionReason } from "@/watcher/deal-filter";
import type { DealJudge, DealJudgeInput, DealJudgeVerdict } from "@/watcher/types";

import { computeAnalysisFingerprint } from "./analysis-fingerprint";
import { canReuseRecentAnalysis } from "./analysis-reuse";
import { logCostOptimization } from "./cost-optimization-log";
import {
  expireManualShopeeDeal,
  findExistingDeal,
  loadExistingShopeeDealSnapshot,
  upsertManualShopeeDeal,
  type UpsertManualShopeeDealInput,
} from "./deal-write";
import { extractShopeeProductFacts } from "./extract-product-facts";
import type { BoundedFetchResult } from "./http";
import { extractStoredJudgeCache, resolveJudgeCache } from "./judge-cache";
import { buildShopeeMarketJudge } from "./market-deal-judge";
import { extractKnownRetailerUrls } from "./market/known-retailer-urls";
import type { MarketPriceProviderResult, MarketPriceQuery } from "./market/types";
import { evaluatePriceIntelligence, type IntelligenceResult } from "@/intelligence/pipeline";
import type { PricePoint } from "@/intelligence/types";
import { hasIndependentMarketEvidence, qualifyShopeeDealAgainstMarket, type ShopeeMarketQualification } from "./market-qualify";
import { MANUAL_DEAL_EXISTS_REASON } from "./apify-verification-report";
import { completeShopeeRefreshJob } from "./refresh-queue";
import { resolveShopeeAffiliateLink } from "./resolve-link";
import type {
  AnalyzeShopeeLinkResult,
  ShopeeAnalysisFailure,
  ShopeeBrowserResolutionRequired,
  ShopeeManualFactsWithPrice,
  ShopeeNotADealResult,
} from "./types";

/** The shape both `deals.reason.marketBenchmark` (deal-write.ts) and the admin-facing result echo — admin transparency only, never re-derived from this stored copy. */
type ShopeeDealMarketBenchmark = NonNullable<UpsertManualShopeeDealInput["marketBenchmark"]>;
type ShopeeDealComparison = NonNullable<UpsertManualShopeeDealInput["comparison"]>;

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

/**
 * Optional, admin/social-display-only context carried through to
 * `deals.reason` (and echoed back on the returned result for the admin
 * review UI) — never seen by DealJudge, never used in the deterministic
 * filter above. Produced by the (now-optional) Price Breakdown evidence
 * path (analyze-captured.ts) when Shopee's popup was captured and
 * validated successfully. Task section 14: "Shopee-listed reference" —
 * purely secondary display context, never required for the pipeline to
 * proceed.
 */
export interface ShopeeDealMetadata {
  evidenceSource?: "price_breakdown";
  sellerProductDiscount?: number | null;
  voucherPrice?: number | null;
  voucherSavings?: number | null;
}

export interface ShopeeDealPipelineOptions {
  /** Which management_source the resulting deal row carries. Default "manual" (admin / Chrome-extension flow); "automated" for Apify discovery. */
  managementSource?: ManagementSource;
  /** Overridable for tests. Defaults to createDeepSeekDealJudge(). */
  judge?: DealJudge;
  dealMetadata?: ShopeeDealMetadata;
  /** Overridable for tests — see market-qualify.ts. Defaults to the real (Cheapskit-existing-data-only) provider. */
  fetchMarketObservations?: (query: MarketPriceQuery) => Promise<MarketPriceProviderResult>;
  /**
   * The listing has ALREADY been persisted by the caller (the Apify ingestion
   * run did it moments ago). Skips the redundant listing re-persist and the
   * refresh-queue completion — roughly 7-10 Supabase requests saved on a path
   * that is request-budgeted. The listing is only referenced by id from here on.
   */
  existingListingId?: string;
  /**
   * Called immediately before the AI judge. Returning a string DEFERS the
   * verification: the judge is not called, no deal is created/updated/expired,
   * and the result is the existing AI_UNAVAILABLE ("verification unavailable,
   * retry later") outcome. Used by the budget-bounded automated path when its
   * market evidence was cut short by the request budget.
   */
  deferJudge?: () => string | null;
  /**
   * Automated runs only: resolves this listing's own price points for historical price intelligence (null =
   * unavailable, which is "no information", never a verdict). Omitted by the manual flow, whose behaviour is unchanged.
   */
  loadHistoryPoints?: () => Promise<PricePoint[] | null>;
}

export interface AnalyzeShopeeLinkOptions extends ShopeeDealPipelineOptions {
  /** Overridable for tests — see resolve-link.ts. Defaults to a real bounded HTTPS fetch. */
  fetcher?: (url: string) => Promise<BoundedFetchResult>;
}

export interface ResolveShopeeManualFactsOptions {
  /** Overridable for tests — see resolve-link.ts. Defaults to a real bounded HTTPS fetch. */
  fetcher?: (url: string) => Promise<BoundedFetchResult>;
}

/** Either a terminal early-exit result (the caller must stop here) or the trusted facts ready for `runShopeeDealPipeline`. */
export type ResolveShopeeManualFactsResult =
  | ShopeeAnalysisFailure
  | ShopeeBrowserResolutionRequired
  | { status: "ok"; facts: ShopeeManualFactsWithPrice };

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

function buildMarketBenchmark(qualification: ShopeeMarketQualification): ShopeeDealMarketBenchmark | null {
  if (qualification.marketEvidence.status !== "ok") {
    return null;
  }

  return {
    officialRrp: qualification.marketEvidence.officialRrp,
    officialRrpUrl: qualification.marketEvidence.officialRrpUrl,
    medianRetailPrice: qualification.marketEvidence.medianRetailPrice,
    lowestRetailPrice: qualification.marketEvidence.lowestRetailPrice,
    retailerCount: qualification.marketEvidence.retailerCount,
    confidence: qualification.marketEvidence.confidence,
    observations: qualification.marketEvidence.observations.map((observation) => ({
      merchantName: observation.merchantName,
      price: observation.price,
      url: observation.url,
      observedAt: observation.observedAt,
      identityConfidence: observation.identityConfidence,
      // Cost-optimization (task Part B section 13/16): persisted so a
      // FUTURE analysis of this exact listing can (a) re-try this URL
      // directly before ever calling Tavily again (market/known-retailer-
      // urls.ts), and (b) skip re-calling DeepSeek for the SAME
      // (source-identity, candidate-title) pair if neither has materially
      // changed (market/identity-fingerprint.ts + market/match-cache.ts).
      ...(observation.productTitle ? { productTitle: observation.productTitle } : {}),
      ...(observation.aiOutcome ? { aiOutcome: observation.aiOutcome } : {}),
      ...(observation.sourceIdentityFingerprint ? { sourceIdentityFingerprint: observation.sourceIdentityFingerprint } : {}),
    })),
  };
}

/**
 * A reanalysis that no longer qualifies must not leave a previously-active
 * manual Shopee deal stale on the public site (task section 11: "do not
 * leave a stale active public deal" / section 16 duplicate test). Only ever
 * touches a deal that is BOTH currently `active` AND `manual` — an
 * already-expired/candidate/automated row is left alone.
 */
async function expireIfStaleActiveOwnedDeal(
  owner: ManagementSource,
  dealId: string | null | undefined,
  status: string | null | undefined,
  managementSource: string | null | undefined
): Promise<void> {
  // Only a deal owned by THIS pipeline mode is ever expired: a manual run
  // never touches an automated row and an automated (Apify) run never
  // touches a manual one.
  if (dealId && status === "active" && managementSource === owner) {
    await expireManualShopeeDeal(dealId);
  }
}

function buildComparison(qualification: ShopeeMarketQualification): ShopeeDealComparison | null {
  if (qualification.marketEvidence.status !== "ok") {
    return null;
  }

  return {
    vsLowestRetailSavings: qualification.comparison.vsLowestRetailSavings,
    vsLowestRetailDiscountPercent: qualification.comparison.vsLowestRetailDiscountPercent,
    vsRrpSavings: qualification.comparison.vsRrpSavings,
    vsRrpDiscountPercent: qualification.comparison.vsRrpDiscountPercent,
  };
}

/**
 * Deterministic filter -> idempotency check -> persist -> DealJudge ->
 * deal write, for an already-trusted `ShopeeManualFacts` (currentPrice
 * guaranteed non-null). "Already-trusted" means the CALLER already
 * established `facts.itemId`/`facts.shopId`/`facts.currentPrice` however it
 * needed to (server-side extraction, or a re-verified browser capture) —
 * this function does not re-derive identity or re-fetch anything itself.
 */
export async function runShopeeDealPipeline(
  facts: ShopeeManualFactsWithPrice,
  options: ShopeeDealPipelineOptions = {}
): Promise<AnalyzeShopeeLinkResult> {
  const { currentPrice } = facts;
  // Who owns the deal row this run may create/refresh/expire. Defaults to the
  // original manual/extension behaviour; the Apify path passes "automated"
  // (src/shopee/apify-verification.ts) so it reuses this exact qualification
  // + judging logic without ever being recorded as a manual deal.
  const owner: ManagementSource = options.managementSource ?? "manual";

  // Resolved BEFORE market qualification (rather than only once the
  // deterministic filter passes) so every outcome below — including the
  // two early rejections right after the filter — can look up whether this
  // exact listing already has a previously-active manual deal to expire
  // (task section 11), AND so the cross-batch recent-analysis-reuse
  // short-circuit immediately below (task Part B section 9) can decide
  // whether to skip market qualification (hence Tavily) and DealJudge
  // entirely — something the OLD ordering could never do, since
  // qualification used to run unconditionally before this snapshot was
  // ever loaded.
  const marketplaceIds = await loadMarketplaceIds();
  const marketplaceId = marketplaceIds.get(SHOPEE_MARKETPLACE_SLUG);

  if (marketplaceId === undefined) {
    return { status: "RESOLUTION_FAILED", reason: "The Shopee marketplace is not configured in this environment." };
  }

  // Cheap idempotency/staleness check: tells us whether this listing has
  // ever been analysed before, and if so what its current deal looks like —
  // reused both for the ALREADY_EXISTS short-circuit below and for expiring
  // a stale active deal on any non-qualifying outcome (task section 11: "a
  // reanalysed listing that no longer qualifies must not leave a stale
  // active public deal").
  const snapshot = await loadExistingShopeeDealSnapshot(marketplaceId, facts.itemId, DEFAULT_VARIANT_ID);
  const storedJudge = snapshot ? extractStoredJudgeCache(snapshot.reason) : null;

  // An automated (Apify) run never competes with a manual deal: the manual
  // flow owns that row and its own recheck cycle. Returned BEFORE any Tavily/
  // DeepSeek work.
  if (owner === "automated" && snapshot?.dealId && snapshot.managementSource === "manual") {
    return {
      status: "ALREADY_EXISTS",
      facts,
      discountPercent: snapshot.discountPercent ?? 0,
      savingsAmount: snapshot.savingsAmount ?? 0,
      score: 0,
      verdictReason: MANUAL_DEAL_EXISTS_REASON,
      dealId: snapshot.dealId,
      listingId: snapshot.listingId,
    };
  }

  // -----------------------------------------------------------------------
  // Cost-saver: cross-batch recent-analysis reuse (task Part B section 9)
  // -----------------------------------------------------------------------
  // src/shopee/recheck.ts already has this exact "price unchanged + still
  // in stock + market benchmark not yet due -> skip Tavily/DeepSeek" gate
  // for its OWN scheduled-recheck flow, but that only ever fires on a
  // ~3h due window. Applying the SAME gate here means a brand-new
  // analyzeShopeeAffiliateLink call — a re-pasted link, a bulk-queue
  // re-run, a fresh admin session in a SEPARATE batch — benefits from it
  // too, without waiting for the due window. The factual capture itself
  // (facts.currentPrice/facts.availability) is NEVER skipped — only the
  // market-qualification + DealJudge work that would otherwise follow it.
  if (
    snapshot?.dealId &&
    snapshot.dealStatus === "active" &&
    snapshot.managementSource === owner &&
    storedJudge &&
    canReuseRecentAnalysis({
      currentPrice,
      storedCurrentPrice: snapshot.currentPrice,
      availability: facts.availability,
      reason: snapshot.reason,
    })
  ) {
    logCostOptimization("deal-analysis", "RECENT_ANALYSIS_REUSED");
    logCostOptimization("market-discovery", "SKIPPED_RECENT_ANALYSIS");
    logCostOptimization("tavily", "SKIPPED_RECENT_ANALYSIS");
    logCostOptimization("deal-judge", "SKIPPED_RECENT_ANALYSIS");

    return {
      status: "ALREADY_EXISTS",
      facts,
      discountPercent: snapshot.discountPercent ?? 0,
      savingsAmount: snapshot.savingsAmount ?? 0,
      score: storedJudge.score,
      verdictReason: "Recent analysis reused — Shopee price and market comparison are both still fresh.",
      dealId: snapshot.dealId,
      listingId: snapshot.listingId,
      recentAnalysisReused: true,
    };
  }

  // Malaysia retail benchmark computed ONCE, BEFORE the deterministic
  // filter — it decides what reference price qualification is even judged
  // against (task: "Malaysia retail benchmark is now PRIMARY"). Cost-saver
  // (task Part B section 13): previously-accepted retailer URLs for this
  // exact listing are threaded straight through, so the acquisition-backed
  // provider can re-verify them directly before ever spending a Tavily
  // search.
  const qualification = await qualifyShopeeDealAgainstMarket(
    {
      productTitle: facts.title,
      shopeePrice: currentPrice,
      sellerOriginalPrice: facts.referencePrice,
      knownRetailerUrls: extractKnownRetailerUrls(snapshot?.reason),
    },
    { fetchMarketObservations: options.fetchMarketObservations }
  );

  // PRICE & MARKET INTELLIGENCE (automated runs only; the manual flow is unchanged). One deterministic fusion of the
  // market observations just accepted (cached + live), Cheapskit's own price history, official RRP and the seller's
  // claim. Only a safe fusion may supply the reference price and the independent evidence an automated deal needs.
  let intelligence: IntelligenceResult | null = null;

  if (owner === "automated") {
    intelligence = await evaluatePriceIntelligence({
      currentPrice,
      shopeeTitle: facts.title,
      sellerOriginalPrice: facts.referencePrice,
      marketObservations: qualification.marketEvidence.observations,
      loadHistoryPoints: options.loadHistoryPoints,
    });
  }

  const intelligenceSafe = intelligence?.fused.safeForAutomatedActivation === true;
  const historyOnlyReference = intelligenceSafe && intelligence?.fused.referenceSource === "history";
  // The fused reference replaces the market median/seller price only when it is SAFE; otherwise the original
  // qualification stands (and an automated run stops below for lack of independent evidence).
  const effectiveReferencePrice = owner === "automated" && intelligenceSafe ? (intelligence!.fused.referencePrice as number) : qualification.referencePrice;

  const filterResult = passesCheapDealFilter({
    currentPrice,
    referencePrice: effectiveReferencePrice,
    availability: facts.availability,
  });

  if (!filterResult.passes) {
    // A pure DATA GAP (no market evidence AND no reference at all) is missing information, not a negative verdict: an
    // automated deal is never expired for it (an evidence/intelligence outage must not retire a valid deal). Manual
    // behaviour is unchanged.
    const dataGapOnly = qualification.evidenceType === null && filterResult.reason === "NO_REFERENCE_OR_PREVIOUS_PRICE";

    if (!(owner === "automated" && dataGapOnly)) {
      await expireIfStaleActiveOwnedDeal(owner, snapshot?.dealId, snapshot?.dealStatus, snapshot?.managementSource);
    }

    // Distinguish a genuine DATA GAP ("Cheapskit found no Malaysian retail
    // comparison AND Shopee showed no reference price at all") from every
    // other rejection reason. `qualification.evidenceType === null` can
    // only combine with this ONE filter rejection reason (referencePrice
    // is null by construction whenever evidenceType is null — see
    // market-qualify.ts's own contract), so this check never masks a
    // genuinely bad deal (UNAVAILABLE, BELOW_THRESHOLD, etc.) as a mere
    // data gap. Never worded as "No reference/original price could be
    // read" (task: that phrasing is misleading here — the Shopee capture
    // itself succeeded fine).
    if (qualification.evidenceType === null && filterResult.reason === "NO_REFERENCE_OR_PREVIOUS_PRICE") {
      return {
        status: "MARKET_BENCHMARK_UNAVAILABLE",
        reason: "No credible Malaysian retail comparison was found for this product yet.",
        facts,
        ...(intelligence ? { priceIntelligence: intelligence.snapshot } : {}),
      };
    }

    return { status: "NOT_A_DEAL", reason: mapRejectionReason(filterResult.reason as DealFilterRejectionReason), facts };
  }

  // filterResult.passes guarantees both numbers below are real, positive,
  // and currentPrice < referencePrice — see deal-filter.ts's own contract.
  // CHEAPSKIT RULE: the seller's own original / strike-through price is never, by itself, enough to
  // activate an AUTOMATED deal. Without independent evidence (credible external Malaysian retail
  // pricing at HIGH/MEDIUM confidence) an automated run stops here: no AI judge call, no deal write,
  // no expiry of an existing deal (thin evidence can be our own request cap, not a verdict on the
  // deal). The manual / extension flow is unchanged — a human reviews that path.
  // Safety gate (deterministic — nothing after this point, including the AI judge, can override it): an automated deal
  // needs a SAFE fused reference AND either the existing independent market-evidence rule or meaningful history.
  if (owner === "automated" && !(intelligenceSafe && (hasIndependentMarketEvidence(qualification) || historyOnlyReference))) {
    return {
      status: "MARKET_BENCHMARK_UNAVAILABLE",
      reason:
        "No independent Malaysian market evidence (credible external retail pricing) was found. The seller's own original price alone is never enough to activate an automated deal.",
      facts,
      ...(intelligence ? { priceIntelligence: intelligence.snapshot } : {}),
    };
  }

  const discountPercent = filterResult.discountPercent as number;
  const savingsAmount = filterResult.savingsAmount as number;
  const referencePrice = effectiveReferencePrice as number;
  const evidenceType: NonNullable<ShopeeMarketQualification["evidenceType"]> = historyOnlyReference
    ? "CHEAPSKIT_PRICE_HISTORY"
    : (qualification.evidenceType as NonNullable<ShopeeMarketQualification["evidenceType"]>);
  const marketBenchmark = buildMarketBenchmark(qualification);
  const comparison = buildComparison(qualification);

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
      evidenceType,
      ...(marketBenchmark ? { marketBenchmark } : {}),
    ...(intelligence ? { priceIntelligence: intelligence.snapshot } : {}),
      ...(intelligence ? { priceIntelligence: intelligence.snapshot } : {}),
      ...(comparison ? { comparison } : {}),
    };
  }

  const listing: NormalizedListing = {
    marketplaceSlug: SHOPEE_MARKETPLACE_SLUG,
    externalProductId: facts.itemId,
    externalMerchantId: facts.shopId,
    title: facts.title,
    merchantName: facts.shopName ?? `Shopee Shop ${facts.shopId}`,
    // Only ever undefined via qualification's own LOW-confidence
    // short-circuit, which never reaches this point (see market-qualify.ts)
    // — filterResult.passes guarantees identity.brand is non-null here.
    brand: qualification.identity.brand ?? undefined,
    currentPrice,
    // Shopee's OWN raw claimed reference price — a marketplace fact,
    // unrelated to which evidence qualified this as a deal above.
    originalPrice: facts.referencePrice ?? undefined,
    currency: facts.currency,
    productUrl: facts.canonicalUrl,
    // The admin's original link, preserved verbatim — never the canonical
    // productUrl above (task section 3/8).
    affiliateUrl: facts.affiliateUrl,
    imageUrl: facts.imageUrl ?? undefined,
    // Production fix (category-assignment investigation, revised): Shopee's
    // own manual-capture path has no dedicated category field to preserve
    // (confirmed by tracing tools/shopee-capture-extension's extraction —
    // it reads only title/price/availability/image, never a category
    // breadcrumb), so there is no live source category to pass through
    // untouched here. What IS already stored and reusable is the captured
    // product TITLE — classified via the SHARED, purpose-built title
    // classifier every ingestion/admin/reconciliation path now uses
    // (classifyProductTitleCategory, src/ingestion/category-resolver.ts),
    // never a second Shopee-specific classifier and never DeepSeek. This
    // deliberately replaced the earlier `mapShopeeCategoryToSlug` call —
    // that function normalizes a category LABEL ("Home Appliances"), not a
    // product TITLE ("Toshiba QLED TV"), and matched almost nothing when
    // misapplied here (the exact root cause of 71/71 unmatched products in
    // production — see category-resolver.ts's own doc). `undefined` (no
    // confident match) is handled identically to every other ingestion path
    // — persistNormalizedListingObservation stores `category_id: null`
    // rather than guessing (see src/ingestion/observe-listing.ts).
    categorySlug: classifyProductTitleCategory(facts.title),
  };

  let listingId: string;

  if (options.existingListingId !== undefined) {
    listingId = options.existingListingId;
  } else {
    const observation = await persistNormalizedListingObservation(listing);

    if (!observation.ok) {
      return { status: "RESOLUTION_FAILED", reason: `Could not save the observed product: ${observation.reason}` };
    }

    listingId = observation.listingId;
  }

  // Shopee Priority Refresh Scheduler (task Part H section 12): "reuse the
  // successful existing Shopee ingestion boundary... on successful
  // factual capture, complete the queue job automatically." This is that
  // ONE hook — completeShopeeRefreshJob is fully best-effort (never
  // throws) and touches only shopee_listing_refresh_state, never anything
  // this deal pipeline itself reads or returns. Awaited (not
  // fire-and-forget) since this is an admin-triggered, low-frequency path
  // (never the public/high-volume retailer-fetch hot path the prior
  // incident was about) — a dropped background promise on a Cloudflare
  // Worker is a real risk this codebase already learned to avoid.
  if (options.existingListingId === undefined) {
    await completeShopeeRefreshJob(listingId);
  }

  const existingDeal = await findExistingDeal(listingId);
  const eventType = existingDeal ? "PRICE_DROP" : "NEW_DEAL";

  // Second guard (the snapshot above only sees active/candidate rows): never
  // let an automated run proceed to the DealJudge / upsert against a row a
  // human-driven flow owns.
  if (owner === "automated" && existingDeal?.managementSource === "manual") {
    return {
      status: "ALREADY_EXISTS",
      facts,
      discountPercent,
      savingsAmount,
      score: 0,
      verdictReason: MANUAL_DEAL_EXISTS_REASON,
      dealId: existingDeal.id,
      listingId,
      evidenceType,
    };
  }

  const judgeInput: DealJudgeInput = {
    product: {
      externalProductId: facts.itemId,
      title: facts.title,
      productUrl: facts.canonicalUrl,
      brand: qualification.identity.brand,
    },
    currentPrice,
    referencePrice,
    discountPercent,
    savingsAmount,
    availability: facts.availability,
    retailer: { sourceId: SHOPEE_RETAILER_SOURCE_ID, marketplaceSlug: SHOPEE_MARKETPLACE_SLUG, name: "Shopee Malaysia" },
    provenance: { watchPageUrl: facts.canonicalUrl },
    // This flow only ever reaches here with an admin-supplied affiliate URL.
    affiliateAvailable: facts.affiliateUrl.length > 0,
    evidenceType: "RETAILER_REFERENCE",
    eventType,
  };

  // -----------------------------------------------------------------------
  // Cost-saver: DealJudge fingerprint cache (task Part B section 10/11/20)
  // -----------------------------------------------------------------------
  // A deterministic fingerprint of every fact that could change DealJudge's
  // verdict — if it matches the fingerprint the PREVIOUSLY stored verdict
  // was judged from (same judge/prompt version too), that verdict is reused
  // verbatim and DeepSeek is never called again for it. This is the
  // fallback path a stale-benchmark MARKET_REFRESHED recheck (or a fresh
  // analysis whose facts simply landed on identical numbers) takes when the
  // cross-batch short-circuit above didn't already apply.
  const inputFingerprint = computeAnalysisFingerprint({
    marketplaceSlug: SHOPEE_MARKETPLACE_SLUG,
    externalProductId: facts.itemId,
    externalMerchantId: facts.shopId,
    variantId: DEFAULT_VARIANT_ID,
    currentPrice,
    availability: facts.availability,
    medianRetailPrice: qualification.marketEvidence.status === "ok" ? qualification.marketEvidence.medianRetailPrice : null,
    lowestRetailPrice: qualification.marketEvidence.status === "ok" ? qualification.marketEvidence.lowestRetailPrice : null,
    sellerListedOriginalPrice: facts.referencePrice,
    marketConfidence: qualification.marketEvidence.status === "ok" ? qualification.marketEvidence.confidence : "NONE",
    acceptedRetailerEvidence:
      qualification.marketEvidence.status === "ok"
        ? qualification.marketEvidence.observations.map((o) => ({
            merchantName: o.merchantName,
            url: o.url,
            price: o.price,
            identityConfidence: o.identityConfidence,
          }))
        : [],
    cheaperElsewhere: Boolean(comparison && ((comparison.vsLowestRetailSavings ?? 0) > 0 || (comparison.vsRrpSavings ?? 0) > 0)),
    discountPercent,
    savingsAmount,
  });

  const judgeCacheDecision = resolveJudgeCache(storedJudge, inputFingerprint);

  let verdict: DealJudgeVerdict;

  const deferral = options.deferJudge?.() ?? null;

  if (deferral !== null) {
    // Same shape the judge itself returns when AI is unavailable, so the
    // existing AI_UNAVAILABLE handling below applies: nothing is created,
    // refreshed or expired, and the listing/price history stay as stored.
    verdict = { verdict: "WATCH", score: 0, reason: `${AI_UNAVAILABLE_REASON_PREFIX} — ${deferral}` };
  } else if (judgeCacheDecision.reuse) {
    logCostOptimization("deal-judge", "FINGERPRINT_CACHE_HIT");
    verdict = { verdict: judgeCacheDecision.verdict, score: judgeCacheDecision.score, reason: judgeCacheDecision.reason };
  } else {
    logCostOptimization("deal-judge", "DEEPSEEK_CALLED");

    // Default judge is the Malaysia-market-aware adapter, reusing the SAME
    // qualification computed above — never a second market-data fetch.
    // `options.judge` (tests, and any future evidence path that wants a
    // plain judge) bypasses this entirely.
    const judge: DealJudge =
      options.judge ??
      buildShopeeMarketJudge(
        facts.title,
        { price: currentPrice, qualifier: facts.priceQualifier, sellerOriginalPrice: facts.referencePrice },
        qualification,
        ...(intelligence
          ? [{
              referencePrice: intelligence.fused.referencePrice,
              referenceSource: intelligence.fused.referenceSource,
              confidence: intelligence.fused.confidence,
              dealConfidence: intelligence.fused.dealConfidence,
              discountVsReferencePct: intelligence.fused.discountVsReferencePct,
              historicalPosition: intelligence.fused.historicalPosition,
              marketRetailerCount: intelligence.fused.marketRetailerCount,
              median90d: intelligence.fused.median90d,
              historicalLow90d: intelligence.fused.historicalLow90d,
              historyQuality: intelligence.fused.historyQuality,
            }]
          : [])
      );

    verdict = await judge.evaluate(judgeInput);
  }

  if (verdict.score === 0 && verdict.reason.startsWith(AI_UNAVAILABLE_REASON_PREFIX)) {
    return { status: "AI_UNAVAILABLE", reason: verdict.reason };
  }

  if (verdict.verdict === "IGNORE") {
    await expireIfStaleActiveOwnedDeal(owner, existingDeal?.id, existingDeal?.status, existingDeal?.managementSource);

    return {
      status: "IGNORE",
      facts,
      discountPercent,
      savingsAmount,
      score: verdict.score,
      verdictReason: verdict.reason,
      evidenceType,
      ...(marketBenchmark ? { marketBenchmark } : {}),
    ...(intelligence ? { priceIntelligence: intelligence.snapshot } : {}),
      ...(intelligence ? { priceIntelligence: intelligence.snapshot } : {}),
      ...(comparison ? { comparison } : {}),
    };
  }

  const minScore = getAiDealJudgeMinScore();

  if (verdict.verdict === "STRONG_DEAL" && verdict.score >= minScore) {
    const upserted = await upsertManualShopeeDeal(
      {
        listingId,
        currentPrice,
        referencePrice,
        savingsAmount,
        discountPercent,
        evidenceType: "RETAILER_REFERENCE",
        eventType,
        aiVerdict: verdict.verdict,
        aiScore: verdict.score,
        aiReason: verdict.reason,
        aiJudgeInputFingerprint: inputFingerprint,
        marketEvidenceType: evidenceType,
        evidenceSource: options.dealMetadata?.evidenceSource,
        sellerProductDiscount: options.dealMetadata?.sellerProductDiscount,
        voucherPrice: options.dealMetadata?.voucherPrice,
        voucherSavings: options.dealMetadata?.voucherSavings,
        marketBenchmark,
        comparison,
        managementSource: owner,
        priceIntelligence: intelligence?.snapshot ?? null,
      },
      existingDeal
    );

    // Daily Social Deal Desk (task: "BUILD: CHEAPSKIT DAILY SOCIAL DEAL
    // DESK" section 5) — the exact same auto-queue hook
    // src/deals/verify-website-candidate.ts's promoteWithSocial() already
    // uses for the website pipeline, applied here for Shopee. Best-effort:
    // a social-queueing failure must never fail Shopee deal qualification
    // itself. The existing sale-event eligibility check
    // (src/social/sale-event.ts, called from inside this same function)
    // is what actually decides whether this represents a genuinely NEW
    // social event today — a recheck with no meaningful price/deal change
    // is filtered out there, never here.
    try {
      await autoQueueSocialCandidatesForActivatedDeals([
        {
          dealId: upserted.dealId,
          score: verdict.score,
          discountPercent,
          savingsAmount,
          currentPrice,
          referencePrice,
        },
      ]);
    } catch (error) {
      console.error("[shopee] automatic social queueing threw unexpectedly:", error);
    }

    return {
      status: "STRONG_DEAL",
      facts,
      discountPercent,
      savingsAmount,
      score: verdict.score,
      verdictReason: verdict.reason,
      dealId: upserted.dealId,
      listingId,
      evidenceType,
      ...(facts.referencePrice != null ? { sellerOriginalPrice: facts.referencePrice } : {}),
      ...(options.dealMetadata?.sellerProductDiscount != null ? { sellerProductDiscount: options.dealMetadata.sellerProductDiscount } : {}),
      ...(options.dealMetadata?.voucherPrice != null ? { voucherPrice: options.dealMetadata.voucherPrice } : {}),
      ...(options.dealMetadata?.voucherSavings != null ? { voucherSavings: options.dealMetadata.voucherSavings } : {}),
      ...(marketBenchmark ? { marketBenchmark } : {}),
    ...(intelligence ? { priceIntelligence: intelligence.snapshot } : {}),
      ...(intelligence ? { priceIntelligence: intelligence.snapshot } : {}),
      ...(comparison ? { comparison } : {}),
    };
  }

  await expireIfStaleActiveOwnedDeal(owner, existingDeal?.id, existingDeal?.status, existingDeal?.managementSource);

  return {
    status: "WATCH",
    facts,
    discountPercent,
    savingsAmount,
    score: verdict.score,
    verdictReason: verdict.reason,
    evidenceType,
    ...(facts.referencePrice != null ? { sellerOriginalPrice: facts.referencePrice } : {}),
    ...(options.dealMetadata?.sellerProductDiscount != null ? { sellerProductDiscount: options.dealMetadata.sellerProductDiscount } : {}),
    ...(options.dealMetadata?.voucherPrice != null ? { voucherPrice: options.dealMetadata.voucherPrice } : {}),
    ...(options.dealMetadata?.voucherSavings != null ? { voucherSavings: options.dealMetadata.voucherSavings } : {}),
    ...(marketBenchmark ? { marketBenchmark } : {}),
    ...(intelligence ? { priceIntelligence: intelligence.snapshot } : {}),
    ...(comparison ? { comparison } : {}),
  };
}

/**
 * The resolve -> fetch -> extract prefix of the manual Shopee intake flow,
 * pulled out on its own so a caller can get trusted `ShopeeManualFactsWithPrice`
 * WITHOUT running the rest of the pipeline (market qualification, DealJudge,
 * persistence) — needed by the recheck flow's cheap "is the price still the
 * same" peek (src/shopee/recheck.ts), which must never touch Tavily/DeepSeek
 * for an unchanged deal. `analyzeShopeeAffiliateLink` below is just this
 * function followed by `runShopeeDealPipeline` — a pure refactor, not a
 * behavior change (see analyze.test.ts, which exercises the combined flow
 * end-to-end and must keep passing unmodified).
 */
export async function resolveShopeeManualFacts(
  affiliateUrl: string,
  options: ResolveShopeeManualFactsOptions = {}
): Promise<ResolveShopeeManualFactsResult> {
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

  if (resolution.status === "IDENTITY_UNRESOLVED") {
    // A REAL, recognised Shopee page — not a broken link — that simply
    // carries no identifiable product identity (e.g. a category/landing
    // page an affiliate redirect can legitimately land on). Not an error:
    // the admin can still recover this via browser capture, which
    // discovers the real product identity from Shopee's own client-side
    // SPA flow instead (analyze-captured.ts's DISCOVER_IDENTITY_CAPTURE
    // path). Never persists a listing, never calls AI, never guesses.
    return {
      status: "BROWSER_RESOLUTION_REQUIRED",
      reason:
        "Cheapskit could not identify the product from Shopee's server redirect. Open the link in your browser to capture the actual product.",
      diagnostic: resolution.diagnostic,
    };
  }

  const extracted = extractShopeeProductFacts(resolution.html);

  if (!extracted.title || extracted.currentPrice === null) {
    return {
      status: "NEEDS_PRODUCT_DATA",
      reason: !extracted.title
        ? "Could not read the product title from the Shopee page."
        : "Could not read a reliable current price from the Shopee page — Shopee's product pages are client-rendered and may not expose price data to a plain fetch.",
      // Identity IS already known — only the page facts were unreadable —
      // so the browser-capture bridge (analyze-captured.ts) has what it
      // needs to verify the Shopee tab it opens is the SAME product.
      shopId: resolution.shopId,
      itemId: resolution.itemId,
    };
  }

  // The admin's pasted URL is the monetization URL — preserved verbatim,
  // never reconstructed from the resolved/canonical URL (task section 3).
  const facts: ShopeeManualFactsWithPrice = {
    marketplace: "shopee",
    itemId: resolution.itemId,
    shopId: resolution.shopId,
    title: extracted.title,
    canonicalUrl: resolution.finalUrl,
    affiliateUrl: affiliateUrl.trim(),
    imageUrl: extracted.imageUrl,
    currentPrice: extracted.currentPrice,
    // Plain meta-tag/JSON-LD extraction has no mechanism to detect an
    // "After Voucher" qualifier — always NORMAL from this path (only the
    // browser-capture path, which reads the rendered DOM, can ever produce
    // AFTER_VOUCHER; see extract.js's own doc).
    priceQualifier: "NORMAL",
    referencePrice: extracted.referencePrice,
    currency: extracted.currency ?? SHOPEE_DEFAULT_CURRENCY,
    availability: extracted.availability,
    shopName: extracted.shopName,
  };

  return { status: "ok", facts };
}

export async function analyzeShopeeAffiliateLink(
  affiliateUrl: string,
  options: AnalyzeShopeeLinkOptions = {}
): Promise<AnalyzeShopeeLinkResult> {
  const resolved = await resolveShopeeManualFacts(affiliateUrl, { fetcher: options.fetcher });

  if (resolved.status !== "ok") {
    return resolved;
  }

  return runShopeeDealPipeline(resolved.facts, options);
}
