/**
 * Manual Shopee deal persistence.
 *
 * Writes to the SAME `deals` table every other Cheapskit deal lives in
 * (task: "Use the existing normal Admin deal system... do not build a
 * second Shopee-specific deal dashboard") — but always as
 * `management_source = 'manual'`, never 'automated'.
 *
 * This matters beyond ownership semantics: src/deals/evaluate.ts's periodic
 * sweep (evaluateDeals()) walks every ACTIVE listing regardless of
 * marketplace and expires an 'automated' deal the moment it cannot find a
 * supporting price-history entry (findPreviousDistinctPrice returns null
 * for a listing with only one observation — exactly what a fresh manual
 * Shopee analysis produces). Writing 'manual' is what makes evaluateListing()
 * skip this row entirely (see its own "Manual takeover" guard) — the same
 * protection an admin's deliberate deal-moderation decision already gets
 * everywhere else in this codebase, applied here because this whole flow
 * IS a deliberate admin decision, not automatic price-history evaluation.
 */

import "server-only";

import { DEAL_ALGORITHM_VERSION } from "@/deals/config";
import { findExistingDeal, type ExistingDealRow } from "@/deals/repository";
import type { ManagementSource } from "@/deals/types";
import { supabaseAdmin } from "@/lib/supabase-admin";

import { JUDGE_CACHE_VERSION } from "./judge-cache";

const UNIQUE_VIOLATION = "23505";

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === UNIQUE_VIOLATION
  );
}

function fail(operation: string, error: unknown): never {
  const message =
    typeof error === "object" && error !== null && "message" in error
      ? String((error as { message?: unknown }).message)
      : String(error);

  throw new Error(`${operation}: ${message}`);
}

export { findExistingDeal, type ExistingDealRow };

export interface ExistingShopeeDealSnapshot {
  listingId: string;
  dealId: string | null;
  dealStatus: string | null;
  managementSource: ManagementSource | null;
  currentPrice: number | null;
  referencePrice: number | null;
  discountPercent: number | null;
  savingsAmount: number | null;
  /** The stored `reason` JSONB — carries `aiJudge` (incl. the fingerprint cache), `marketBenchmark` (incl. previously-accepted retailer URLs), and `marketBenchmarkVerifiedAt`/`marketBenchmarkRefreshAttemptedAt`. Cost-optimization (task Part B) reads this to decide whether a fresh analyze/recheck call can skip Tavily/DeepSeek entirely — never mutated here, read-only. */
  reason: unknown;
}

/**
 * Looks up the listing this Shopee item already resolves to (by its stable
 * marketplace + external-product identity) and, if one exists, its current
 * active/candidate deal's stored prices — enough for the caller (analyze.ts)
 * to recognize "nothing has changed since the last analysis" (ALREADY_EXISTS)
 * without re-running AI. Returns null only when the listing itself has never
 * been observed before (a genuinely first-time analysis).
 */
export async function loadExistingShopeeDealSnapshot(
  marketplaceId: string,
  externalProductId: string,
  externalVariantId: string
): Promise<ExistingShopeeDealSnapshot | null> {
  const { data: listingRow, error: listingError } = await supabaseAdmin
    .from("listings")
    .select("id")
    .eq("marketplace_id", marketplaceId)
    .eq("external_product_id", externalProductId)
    .eq("external_variant_id", externalVariantId)
    .maybeSingle();

  if (listingError) {
    fail("shopee listing lookup failed", listingError);
  }

  if (!listingRow) {
    return null;
  }

  const listingId = (listingRow as { id: string }).id;

  const { data: dealRow, error: dealError } = await supabaseAdmin
    .from("deals")
    .select("id, status, management_source, current_price, reference_price, discount_percent, savings_amount, reason")
    .eq("listing_id", listingId)
    .in("status", ["active", "candidate"])
    .order("detected_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (dealError) {
    fail("shopee deal lookup failed", dealError);
  }

  const deal = dealRow as {
    id: string;
    status: string;
    management_source: ManagementSource;
    current_price: number | string;
    reference_price: number | string | null;
    discount_percent: number | string | null;
    savings_amount: number | string | null;
    reason: unknown;
  } | null;

  return {
    listingId,
    dealId: deal?.id ?? null,
    dealStatus: deal?.status ?? null,
    managementSource: deal?.management_source ?? null,
    currentPrice: deal ? Number(deal.current_price) : null,
    referencePrice: deal && deal.reference_price !== null ? Number(deal.reference_price) : null,
    discountPercent: deal && deal.discount_percent !== null ? Number(deal.discount_percent) : null,
    savingsAmount: deal && deal.savings_amount !== null ? Number(deal.savings_amount) : null,
    reason: deal?.reason ?? null,
  };
}

export interface UpsertManualShopeeDealInput {
  listingId: string;
  currentPrice: number;
  referencePrice: number;
  savingsAmount: number;
  discountPercent: number;
  evidenceType: "RETAILER_REFERENCE";
  /** Default "manual". "automated" for Apify-discovered deals; never mix the two on one row (callers guard against overwriting a manual row). */
  managementSource?: ManagementSource;
  eventType: "NEW_DEAL" | "PRICE_DROP";
  aiVerdict: string;
  aiScore: number;
  aiReason: string;
  /** Cost-optimization (task Part B section 11/12): the fingerprint of the facts this verdict was judged from, plus the judge/prompt version — stored alongside verdict/score/reason inside `reason.aiJudge` so a FUTURE analysis of the same listing can detect "nothing judge-relevant has changed" and skip DeepSeek entirely. Optional so a caller that bypasses the judge (tests, options.judge overrides) is never forced to fabricate one. */
  aiJudgeInputFingerprint?: string;
  /** Which evidence actually qualified this Shopee deal (task: "Malaysia retail benchmark is now PRIMARY") — `RETAILER_REFERENCE` here is the legacy fallback (Shopee's own reference price), used only when no retail benchmark could be computed at all. Not to be confused with the fixed `evidenceType` field above, which is the website-shared vocabulary `passesCheapDealFilter` itself always reports. */
  marketEvidenceType: "MALAYSIA_RETAIL_BENCHMARK" | "RETAILER_REFERENCE" | "CHEAPSKIT_PRICE_HISTORY";
  /** Deterministic price-intelligence snapshot (reference used, confidence, history/market summary, explanation) — stored for admin and the public deal explanation. */
  priceIntelligence?: import("@/intelligence/snapshot").PriceIntelligenceSnapshot | null;
  /**
   * Present only when a captured Price Breakdown popup validated
   * successfully — admin-facing/social-copy "Shopee-listed reference"
   * CONTEXT stored in `deals.reason` only (task section 14), never
   * required, never sent to DealJudge, never used to compute
   * currentPrice/referencePrice/discountPercent/savingsAmount above.
   */
  evidenceSource?: "price_breakdown";
  sellerProductDiscount?: number | null;
  voucherPrice?: number | null;
  voucherSavings?: number | null;
  /** Present only when the Malaysia retail benchmark found ANY usable evidence — admin transparency (task section 16), never re-derived from this stored copy. */
  marketBenchmark?: {
    officialRrp: number | null;
    officialRrpUrl: string | null;
    medianRetailPrice: number | null;
    lowestRetailPrice: number | null;
    retailerCount: number;
    confidence: string;
    observations: Array<{
      merchantName: string;
      price: number;
      url: string;
      observedAt: string;
      identityConfidence: string;
      /** Cost-optimization (task Part B section 13/16) — see market/known-retailer-urls.ts and market/identity-fingerprint.ts. */
      productTitle?: string;
      aiOutcome?: string;
      sourceIdentityFingerprint?: string;
    }>;
  } | null;
  /** Derived comparison metrics — present exactly when marketBenchmark is. */
  comparison?: {
    vsLowestRetailSavings: number | null;
    vsLowestRetailDiscountPercent: number | null;
    vsRrpSavings: number | null;
    vsRrpDiscountPercent: number | null;
  } | null;
}

/**
 * Retires a manually-owned Shopee deal that no longer qualifies on
 * reanalysis (task section 11: "do not leave a stale active public deal").
 *
 * Deliberately NOT `src/deals/repository.ts`'s `expireDeal` — that function
 * refuses any `management_source: 'manual'` row on purpose, to stop the
 * unrelated automated sweep (`src/deals/evaluate.ts`) from ever touching an
 * admin-curated deal. That protection doesn't apply here: the admin
 * re-running Shopee analysis on the same link IS the deliberate manual
 * decision, exactly like `upsertManualShopeeDeal` above already takes over
 * a manual row for the same reason. `score`/`reason` are left untouched,
 * same as `expireDeal` — the row's history of why it once qualified is
 * worth keeping.
 */
export async function expireManualShopeeDeal(dealId: string): Promise<void> {
  const now = new Date().toISOString();

  const { error } = await supabaseAdmin
    .from("deals")
    .update({
      status: "expired",
      expires_at: now,
      last_evaluated_at: now,
      updated_at: now,
    })
    .eq("id", dealId);

  if (error) {
    fail("manual shopee deal expiry failed", error);
  }
}

/**
 * Stamps `last_evaluated_at` (and `updated_at`) ONLY — the cheap "still
 * fresh, nothing changed" recheck path (task Part B section 14: "unchanged
 * price -> update verification freshness only, do NOT rerun Tavily +
 * DeepSeek"). Never touches `status`, `score`, `reason`, or any factual
 * price/discount column — those only ever change via a genuine
 * `runShopeeDealPipeline` re-run (upsertManualShopeeDeal/expireManualShopeeDeal
 * above), never from a mere freshness touch.
 *
 * `last_evaluated_at` (not `updated_at`) is what src/shopee/recheck.ts reads
 * back to decide a deal's Fresh/Due/Overdue status — `updated_at` is also
 * written by unrelated admin moderation actions (hide/reject/expire/activate,
 * src/lib/admin/deals/actions.ts) and would misrepresent freshness if used
 * for that purpose.
 */
export async function touchShopeeDealVerifiedAt(dealId: string): Promise<void> {
  const now = new Date().toISOString();

  const { error } = await supabaseAdmin
    .from("deals")
    .update({ last_evaluated_at: now, updated_at: now })
    .eq("id", dealId);

  if (error) {
    fail("manual shopee deal freshness touch failed", error);
  }
}

/**
 * Merges a `marketBenchmarkRefreshAttemptedAt` timestamp into the deal's
 * EXISTING `reason` — nothing else in `reason`, `status`, `score`, or any
 * factual price column is touched. Distinct from both
 * `touchShopeeDealVerifiedAt` above (which never touches `reason` at all)
 * and `upsertManualShopeeDeal` (which fully REBUILDS `reason` from a
 * genuine pipeline result, also refreshing `reason.marketBenchmarkVerifiedAt`
 * — see that field's own doc for why it, not this one, is the ONLY
 * timestamp the public product page is allowed to read).
 *
 * -----------------------------------------------------------------------------
 * attemptedAt vs verifiedAt (production semantic fix)
 * -----------------------------------------------------------------------------
 * This marker records "a market-benchmark refresh was ATTEMPTED just now" —
 * true whether or not it actually found/accepted anything new. It exists
 * purely for internal retry/cadence control (src/shopee/recheck.ts reads it
 * back to decide whether ANOTHER attempt is due yet, so a Tavily/network
 * failure doesn't cause an attempt to be retried on every subsequent 3h
 * price check — see recheck.ts's own doc). It must NEVER be shown to the
 * public as "Compared as of" — that claim requires `marketBenchmarkVerifiedAt`,
 * which only advances on an ACTUAL successful benchmark recomputation
 * (upsertManualShopeeDeal, when `input.marketBenchmark` is genuinely
 * present). `src/shopee/recheck.ts` calls this function BEFORE re-running
 * the pipeline for a market-only refresh, so the attempt is recorded even
 * if the pipeline's own result is ALREADY_EXISTS (a short-circuit that
 * never itself writes `reason`) or the refresh fails outright.
 */
export async function touchShopeeMarketRefreshAttempt(dealId: string): Promise<void> {
  const now = new Date().toISOString();

  const { data: existing, error: readError } = await supabaseAdmin.from("deals").select("reason").eq("id", dealId).maybeSingle();

  if (readError) {
    fail("shopee market refresh marker read failed", readError);
  }

  const existingReason =
    existing && typeof (existing as { reason: unknown }).reason === "object" && (existing as { reason: unknown }).reason !== null
      ? ((existing as { reason: Record<string, unknown> }).reason)
      : {};

  const { error } = await supabaseAdmin
    .from("deals")
    .update({ reason: { ...existingReason, marketBenchmarkRefreshAttemptedAt: now }, last_evaluated_at: now, updated_at: now })
    .eq("id", dealId);

  if (error) {
    fail("shopee market refresh marker write failed", error);
  }
}

export interface UpsertManualShopeeDealResult {
  dealId: string;
  alreadyExisted: boolean;
}

/**
 * Activates (or refreshes) a manually-owned Shopee deal. Always writes
 * `status: 'active'` — only called after the caller has already confirmed
 * `verdict === "STRONG_DEAL"` at or above the activation threshold (task
 * section 9: "If STRONG_DEAL: create/update...").
 *
 * Takes over `existing` regardless of its current management_source: an
 * admin explicitly analysing this exact Shopee link is itself the manual
 * decision, so any prior automated row for the same listing is superseded
 * rather than left to conflict with `deals_one_active_per_listing`.
 */
export async function upsertManualShopeeDeal(
  input: UpsertManualShopeeDealInput,
  existing: ExistingDealRow | null
): Promise<UpsertManualShopeeDealResult> {
  const now = new Date().toISOString();

  // `reason` is rebuilt from scratch below (not merged) — so a call that
  // happens to lack fresh market evidence THIS time (e.g. Tavily/network
  // failed, and the deal fell back to evaluating against Shopee's own
  // RETAILER_REFERENCE price instead) must not silently ERASE a
  // previously-recorded `marketBenchmarkVerifiedAt` from an earlier,
  // genuinely successful benchmark (task section 5: "Tavily/network fails
  // -> marketBenchmarkVerifiedAt remains unchanged"). Only fetched in
  // exactly that narrow case — an update to an existing deal with no fresh
  // marketBenchmark this call — never on a fresh insert (nothing to
  // preserve) or when fresh evidence WAS found (about to be overwritten
  // with `now` anyway).
  let preservedMarketBenchmarkVerifiedAt: string | null = null;

  if (existing && !input.marketBenchmark) {
    const { data: existingRow } = await supabaseAdmin.from("deals").select("reason").eq("id", existing.id).maybeSingle();
    const existingReason =
      existingRow && typeof (existingRow as { reason: unknown }).reason === "object" && (existingRow as { reason: unknown }).reason !== null
        ? (existingRow as { reason: Record<string, unknown> }).reason
        : null;
    const value = existingReason?.marketBenchmarkVerifiedAt;

    preservedMarketBenchmarkVerifiedAt = typeof value === "string" ? value : null;
  }

  const managementSource: ManagementSource = input.managementSource ?? "manual";

  const reason = {
    algorithmVersion: DEAL_ALGORITHM_VERSION,
    previousPrice: input.referencePrice,
    currentPrice: input.currentPrice,
    savingsAmount: input.savingsAmount,
    discountPercent: input.discountPercent,
    components: { priceDrop: 0, savings: 0, rating: 0, reviews: 0 },
    evidenceType: input.evidenceType,
    marketEvidenceType: input.marketEvidenceType,
    eventType: input.eventType,
    source: managementSource === "automated" ? "shopee-apify" : "shopee-manual-affiliate",
    evidenceSource: input.evidenceSource ?? "product_page",
    ...(input.sellerProductDiscount != null ? { sellerProductDiscount: input.sellerProductDiscount } : {}),
    ...(input.voucherPrice != null ? { voucherPrice: input.voucherPrice } : {}),
    ...(input.voucherSavings != null ? { voucherSavings: input.voucherSavings } : {}),
    // `marketBenchmarkVerifiedAt` is the ONLY timestamp the public product
    // page may ever show as "Compared as of" (production semantic fix:
    // "Separate SHOPEE/DEAL LAST EVALUATED from MARKET BENCHMARK LAST
    // VERIFIED"). It advances to `now` if and only if a market benchmark
    // was ACTUALLY, successfully recomputed from current/recent accepted
    // retail evidence THIS call; otherwise it carries forward whatever was
    // already stored (see preservedMarketBenchmarkVerifiedAt above), never
    // simply dropped. Never set by touchShopeeDealVerifiedAt (cheap
    // freshness touch) or touchShopeeMarketRefreshAttempt (attempt marker,
    // see that function's own attemptedAt-vs-verifiedAt doc) — both of
    // those must never advance this field.
    ...(input.marketBenchmark
      ? { marketBenchmark: input.marketBenchmark, marketBenchmarkVerifiedAt: now }
      : preservedMarketBenchmarkVerifiedAt
        ? { marketBenchmarkVerifiedAt: preservedMarketBenchmarkVerifiedAt }
        : {}),
    ...(input.comparison ? { comparison: input.comparison } : {}),
    ...(input.priceIntelligence ? { priceIntelligence: input.priceIntelligence } : {}),
    aiJudge: {
      verdict: input.aiVerdict,
      score: input.aiScore,
      reason: input.aiReason,
      judgedAt: now,
      // Cost-optimization cache fields (task Part B) — see judge-cache.ts.
      // Omitted (not merely undefined) whenever the caller has no
      // fingerprint to offer, so extractStoredJudgeCache's strict shape
      // check correctly treats this row as "no usable cache" rather than a
      // false match against `undefined === undefined`.
      ...(input.aiJudgeInputFingerprint ? { inputFingerprint: input.aiJudgeInputFingerprint, judgeVersion: JUDGE_CACHE_VERSION } : {}),
    },
  };

  const evaluated = {
    status: "active" as const,
    management_source: managementSource,
    score: input.aiScore,
    current_price: input.currentPrice,
    reference_price: input.referencePrice,
    savings_amount: input.savingsAmount,
    discount_percent: input.discountPercent,
    reason,
    expires_at: null,
    last_evaluated_at: now,
    updated_at: now,
  };

  if (existing) {
    const { error } = await supabaseAdmin.from("deals").update(evaluated).eq("id", existing.id);

    if (error) {
      fail("manual shopee deal update failed", error);
    }

    return { dealId: existing.id, alreadyExisted: true };
  }

  const { data, error } = await supabaseAdmin
    .from("deals")
    .insert({
      listing_id: input.listingId,
      detected_at: now,
      starts_at: now,
      ...evaluated,
    })
    .select("id")
    .single();

  if (!error && data) {
    return { dealId: (data as { id: string }).id, alreadyExisted: false };
  }

  if (isUniqueViolation(error)) {
    const winner = await findExistingDeal(input.listingId);

    if (winner) {
      const { error: updateError } = await supabaseAdmin.from("deals").update(evaluated).eq("id", winner.id);

      if (!updateError) {
        return { dealId: winner.id, alreadyExisted: true };
      }

      fail("manual shopee deal update after conflict failed", updateError);
    }
  }

  fail("manual shopee deal insert failed", error ?? "no row returned");
}
