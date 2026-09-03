/**
 * Additional database access for the Step 1 website-deal AI pipeline —
 * ADDED to the existing deal repository's own tables (`deals`, `listings`),
 * never a new table. Server-only, same posture as src/deals/repository.ts.
 *
 * Kept in its OWN file (rather than growing repository.ts further) the
 * same way src/watcher/watch-page-repository.ts and
 * src/watcher/periodic-recheck-repository.ts are already kept separate
 * from each other — one file per concern.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import { parseAiVerificationState, type AiVerificationState } from "./ai-verification-state";
import { loadWebCrawlMarketplaceIds, type ExistingDealRow } from "./repository";
import type { ManagementSource } from "./types";

/**
 * Looks up a JUST-ingested listing's id by its own `product_url` — the
 * SAME identity key src/watcher/known-listing-prices.ts already uses for
 * this table. Never touches `deals`/`price_history`. Returns null on any
 * failure or when no row matches (never throws).
 */
export async function findListingIdByProductUrl(productUrl: string): Promise<string | null> {
  try {
    const { data, error } = await supabaseAdmin.from("listings").select("id").eq("product_url", productUrl).maybeSingle();

    if (error) {
      console.error("[deals] findListingIdByProductUrl failed:", error.message);

      return null;
    }

    return (data as { id: string } | null)?.id ?? null;
  } catch (error) {
    console.error("[deals] findListingIdByProductUrl threw:", error);

    return null;
  }
}

export interface ListingForAiVerification {
  id: string;
  /** Already validated (see parseAiVerificationState's own migration-safety doc) — null covers "never verified", "column default '{}'", and "malformed/legacy state" identically. */
  aiVerification: AiVerificationState | null;
}

/**
 * ONE read for both the listing id AND its prior AI-verification state
 * (Step 1 Verifier-hardening follow-up 2) — used by
 * createVerifiedWebsiteDealCandidate() in place of a bare id lookup, so the
 * dedupe decision is made from the SAME row read, never a second query that
 * could observe a different moment in time. Never throws; degrades to null
 * (treated as "listing not found yet") on any failure.
 */
export async function findListingForAiVerification(productUrl: string): Promise<ListingForAiVerification | null> {
  try {
    const { data, error } = await supabaseAdmin.from("listings").select("id, ai_verification").eq("product_url", productUrl).maybeSingle();

    if (error) {
      console.error("[deals] findListingForAiVerification failed:", error.message);

      return null;
    }

    if (!data) {
      return null;
    }

    const row = data as { id: string; ai_verification: unknown };

    return { id: row.id, aiVerification: parseAiVerificationState(row.ai_verification) };
  } catch (error) {
    console.error("[deals] findListingForAiVerification threw:", error);

    return null;
  }
}

/**
 * Persists the latest AI DealVerifier decision for one listing (Step 1
 * Verifier-hardening follow-up 2) — a REPLACE, never a merge: unlike
 * patchDealReason's `deals.reason` (which layers evidence from multiple
 * pipeline stages), this column has exactly one writer and one concern, so
 * the previous decision is simply superseded. Best-effort: logs and returns
 * on failure, never throws — a lost dedupe write costs one extra AI call
 * later, never data loss of anything factual (products/listings/
 * price_history are written by a completely separate path).
 */
export async function saveListingAiVerification(listingId: string, state: AiVerificationState): Promise<void> {
  try {
    const { error } = await supabaseAdmin.from("listings").update({ ai_verification: state }).eq("id", listingId);

    if (error) {
      console.error("[deals] saveListingAiVerification failed:", error.message);
    }
  } catch (error) {
    console.error("[deals] saveListingAiVerification threw:", error);
  }
}

/**
 * Terminal, non-public "AI judged this technically-a-deal not worth
 * publishing" state (Part 16) — reuses the EXISTING `rejected` status
 * (Part 16: "prefer existing schema... do NOT create unnecessary new deal
 * statuses"), the same status an admin's own "Reject" moderation action
 * already produces (src/lib/admin/deals/actions.ts). The only difference
 * from an admin rejection is provenance, recorded in `reason.aiJudge`, not
 * in a separate status value — `management_source` stays `'automated'` so
 * a genuinely NEW qualifying event (Part 25 reactivation) can still create
 * a fresh automated candidate later; it is never silently promoted to
 * `'manual'` ownership just because AI once said IGNORE.
 *
 * `reasonPatch` is MERGED onto the deal's current `reason` (read first,
 * same convention as patchDealReason) rather than overwriting it — a
 * rejected website deal still carries its own `evidenceType`/`aiVerifier`
 * history from candidate creation, which must survive being rejected.
 *
 * Same "refuse to touch a manual row" guard as expireDeal — a manually
 * takeover-owned deal must never be silently rejected by this automated
 * pipeline.
 */
export async function rejectDealAsNotWorthPublishing(deal: ExistingDealRow, reasonPatch: Record<string, unknown>): Promise<void> {
  if (deal.managementSource === "manual") {
    console.error("[deals] rejectDealAsNotWorthPublishing refused: manually managed deal", deal.id);

    return;
  }

  try {
    const { data, error: selectError } = await supabaseAdmin.from("deals").select("reason").eq("id", deal.id).maybeSingle();

    if (selectError) {
      console.error("[deals] rejectDealAsNotWorthPublishing select failed:", selectError.message);

      return;
    }

    const currentReason = (data as { reason: Record<string, unknown> } | null)?.reason ?? {};
    const now = new Date().toISOString();

    const { error } = await supabaseAdmin
      .from("deals")
      .update({ status: "rejected", reason: { ...currentReason, ...reasonPatch }, last_evaluated_at: now, updated_at: now })
      .eq("id", deal.id)
      .eq("management_source", "automated" satisfies ManagementSource);

    if (error) {
      console.error("[deals] rejectDealAsNotWorthPublishing failed:", error.message);
    }
  } catch (error) {
    console.error("[deals] rejectDealAsNotWorthPublishing threw:", error);
  }
}

/**
 * Merges a JSON patch into an existing deal's `reason` column WITHOUT
 * touching status/price/score — used to record `aiVerifier`/`aiJudge`
 * metadata (Part 16/33) on a candidate that stays a candidate (e.g. a
 * Judge `WATCH` verdict — Part 14: "keep candidate/watch state
 * internally"). Reads the current `reason` first so a patch never clobbers
 * fields written by an earlier stage of the SAME pipeline.
 */
export async function patchDealReason(dealId: string, patch: Record<string, unknown>): Promise<void> {
  try {
    const { data, error: selectError } = await supabaseAdmin.from("deals").select("reason").eq("id", dealId).maybeSingle();

    if (selectError) {
      console.error("[deals] patchDealReason select failed:", selectError.message);

      return;
    }

    const currentReason = (data as { reason: Record<string, unknown> } | null)?.reason ?? {};
    const now = new Date().toISOString();

    const { error } = await supabaseAdmin
      .from("deals")
      .update({ reason: { ...currentReason, ...patch }, last_evaluated_at: now, updated_at: now })
      .eq("id", dealId);

    if (error) {
      console.error("[deals] patchDealReason update failed:", error.message);
    }
  } catch (error) {
    console.error("[deals] patchDealReason threw:", error);
  }
}

export interface DealFactsRefresh {
  currentPrice: number;
  referencePrice: number;
  savingsAmount: number;
  discountPercent: number;
  /** Omit to leave the deal's own score untouched — e.g. Step 1 Part 21's "still qualifies -> remain active" revalidation refreshes price/discount facts on an already-Judge-scored active deal without re-judging it. */
  score?: number;
}

/**
 * Syncs a candidate's (or an already-active deal's) stored numeric figures
 * to a FRESH observation — current_price/reference_price/savings_amount/
 * discount_percent, and score ONLY when supplied. Deliberately never
 * touches `status` or `reason`: status transitions go through
 * promoteVerifiedCandidateToActive/rejectDealAsNotWorthPublishing/
 * expireDeal, and reason metadata goes through patchDealReason — keeping
 * each concern its own single-purpose write avoids any one of them
 * clobbering what another just wrote. Best-effort: logs and returns on
 * failure, never throws — a stale number on the admin card is a cosmetic
 * issue, never a reason to abort promotion.
 */
export async function refreshDealFacts(dealId: string, facts: DealFactsRefresh): Promise<void> {
  const now = new Date().toISOString();

  const update: Record<string, unknown> = {
    current_price: facts.currentPrice,
    reference_price: facts.referencePrice,
    savings_amount: facts.savingsAmount,
    discount_percent: facts.discountPercent,
    last_evaluated_at: now,
    updated_at: now,
  };

  if (facts.score !== undefined) {
    update.score = facts.score;
  }

  const { error } = await supabaseAdmin.from("deals").update(update).eq("id", dealId);

  if (error) {
    console.error("[deals] refreshDealFacts failed:", error.message);
  }
}

export interface DueWebsiteDealCandidate {
  dealId: string;
}

/** Overfetch factor before filtering to web-crawl-sourced listings client-side — same "fetch a bounded wider window, then filter in JS" convention src/operations/scheduler/run-due-sources.ts's own CANDIDATE_FETCH_LIMIT already uses. */
const DUE_CANDIDATE_FETCH_MULTIPLIER = 5;

interface RawDueCandidateRow {
  id: string;
  detected_at: string;
  listing: { marketplace_id: string } | null;
}

/**
 * Website deal candidates old enough for independent second verification
 * (Part 9: minimum candidate age). Server-only, never throws — degrades to
 * an empty list on any failure, same posture as loadDueWatchTargets.
 */
export async function loadDueWebsiteDealCandidates(minAgeSeconds: number, limit: number): Promise<DueWebsiteDealCandidate[]> {
  if (limit <= 0) {
    return [];
  }

  try {
    const cutoffIso = new Date(Date.now() - minAgeSeconds * 1000).toISOString();

    const { data, error } = await supabaseAdmin
      .from("deals")
      .select("id, detected_at, listing:listings!inner ( marketplace_id )")
      .eq("status", "candidate")
      .eq("management_source", "automated" satisfies ManagementSource)
      .lte("detected_at", cutoffIso)
      .order("detected_at", { ascending: true })
      .limit(limit * DUE_CANDIDATE_FETCH_MULTIPLIER);

    if (error) {
      console.error("[deals] loadDueWebsiteDealCandidates failed:", error.message);

      return [];
    }

    const rows = (data ?? []) as unknown as RawDueCandidateRow[];
    const webCrawlMarketplaceIds = await loadWebCrawlMarketplaceIds();

    return rows
      .filter((row) => row.listing !== null && webCrawlMarketplaceIds.has(row.listing.marketplace_id))
      .slice(0, limit)
      .map((row) => ({ dealId: row.id }));
  } catch (error) {
    console.error("[deals] loadDueWebsiteDealCandidates threw:", error);

    return [];
  }
}
