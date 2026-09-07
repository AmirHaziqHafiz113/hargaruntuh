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
    .select("id, status, management_source, current_price, reference_price")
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
  } | null;

  return {
    listingId,
    dealId: deal?.id ?? null,
    dealStatus: deal?.status ?? null,
    managementSource: deal?.management_source ?? null,
    currentPrice: deal ? Number(deal.current_price) : null,
    referencePrice: deal && deal.reference_price !== null ? Number(deal.reference_price) : null,
  };
}

export interface UpsertManualShopeeDealInput {
  listingId: string;
  currentPrice: number;
  referencePrice: number;
  savingsAmount: number;
  discountPercent: number;
  evidenceType: "RETAILER_REFERENCE";
  eventType: "NEW_DEAL" | "PRICE_DROP";
  aiVerdict: string;
  aiScore: number;
  aiReason: string;
  /** Which evidence actually qualified this Shopee deal (task: "Malaysia retail benchmark is now PRIMARY") — `RETAILER_REFERENCE` here is the legacy fallback (Shopee's own reference price), used only when no retail benchmark could be computed at all. Not to be confused with the fixed `evidenceType` field above, which is the website-shared vocabulary `passesCheapDealFilter` itself always reports. */
  marketEvidenceType: "MALAYSIA_RETAIL_BENCHMARK" | "RETAILER_REFERENCE";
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
    observations: Array<{ merchantName: string; price: number; url: string; observedAt: string; identityConfidence: string }>;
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
    source: "shopee-manual-affiliate",
    evidenceSource: input.evidenceSource ?? "product_page",
    ...(input.sellerProductDiscount != null ? { sellerProductDiscount: input.sellerProductDiscount } : {}),
    ...(input.voucherPrice != null ? { voucherPrice: input.voucherPrice } : {}),
    ...(input.voucherSavings != null ? { voucherSavings: input.voucherSavings } : {}),
    ...(input.marketBenchmark ? { marketBenchmark: input.marketBenchmark } : {}),
    ...(input.comparison ? { comparison: input.comparison } : {}),
    aiJudge: { verdict: input.aiVerdict, score: input.aiScore, reason: input.aiReason, judgedAt: now },
  };

  const evaluated = {
    status: "active" as const,
    management_source: "manual" satisfies ManagementSource,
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
