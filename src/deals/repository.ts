/**
 * All database access for the deal engine.
 *
 * Server-only: everything goes through `supabaseAdmin`, which holds the
 * service-role key. Nothing here may be imported from a client component.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import { priceHistoryLookback } from "./config";
import type {
  DealReason,
  ListingForEvaluation,
  ManagedDealStatus,
  ManagementSource,
  PriceObservation,
} from "./types";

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

/** Numeric columns arrive as JSON numbers, but coerce defensively. */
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

// -----------------------------------------------------------------------------
// Listings and price history
// -----------------------------------------------------------------------------

/** Only active listings are evaluated. */
export async function loadActiveListings(): Promise<ListingForEvaluation[]> {
  const { data, error } = await supabaseAdmin
    .from("listings")
    .select("id, marketplace_id, current_price, rating, review_count")
    .eq("is_active", true);

  if (error) {
    fail("active listing load failed", error);
  }

  const rows = (data ?? []) as Array<{
    id: string;
    marketplace_id: string;
    current_price: number | string;
    rating: number | string | null;
    review_count: number | null;
  }>;

  return rows.map((row) => ({
    listingId: row.id,
    marketplaceId: row.marketplace_id,
    currentPrice: toNumber(row.current_price),
    rating: toNullableNumber(row.rating),
    reviewCount: toNullableNumber(row.review_count),
  }));
}

/**
 * `marketplace_id` values belonging to a `web-crawl` `data_sources` row —
 * used only to decide, per listing, whether automatic deal activation is
 * allowed (see source-policy.ts). Loaded ONCE per evaluation pass, not per
 * listing — the same "load once, index in JS" shape src/ingestion/ingest.ts
 * already uses for `loadMarketplaceIds()`/`loadCategoryIds()`.
 *
 * The literal `"web-crawl"` here must match
 * `WEB_CRAWL_SOURCE_TYPE` (src/operations/retailers/types.ts) — not
 * imported directly to avoid src/deals/* depending on a specific
 * retailer-onboarding feature module; the two are kept in sync by the tests
 * for each.
 */
export async function loadWebCrawlMarketplaceIds(): Promise<Set<string>> {
  const { data, error } = await supabaseAdmin
    .from("data_sources")
    .select("marketplace_id")
    .eq("source_type", "web-crawl");

  if (error) {
    fail("web-crawl marketplace lookup failed", error);
  }

  const rows = (data ?? []) as Array<{ marketplace_id: string | null }>;

  return new Set(
    rows
      .map((row) => row.marketplace_id)
      .filter((marketplaceId): marketplaceId is string => marketplaceId !== null)
  );
}

/**
 * Recent observations for one listing, newest first.
 *
 * Ordered explicitly by `observed_at` descending with `id` descending as a
 * stable tiebreaker — two observations can share a timestamp, and `id` is a
 * monotonic bigint identity, so the ordering is total and deterministic. This
 * is the access path the `price_history (listing_id, observed_at DESC)` index
 * from migration 0003 serves.
 */
export async function loadRecentPriceHistory(
  listingId: string
): Promise<PriceObservation[]> {
  const { data, error } = await supabaseAdmin
    .from("price_history")
    .select("id, price, observed_at")
    .eq("listing_id", listingId)
    .order("observed_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(priceHistoryLookback);

  if (error) {
    fail("price history load failed", error);
  }

  const rows = (data ?? []) as Array<{
    id: number;
    price: number | string;
    observed_at: string;
  }>;

  return rows.map((row) => ({
    id: row.id,
    price: toNumber(row.price),
    observedAt: row.observed_at,
  }));
}

// -----------------------------------------------------------------------------
// Deals
// -----------------------------------------------------------------------------

/**
 * An existing active/candidate deal for a listing. `managementSource` decides
 * whether automatic evaluation is allowed to touch it — see findExistingDeal.
 */
export interface ExistingDealRow {
  id: string;
  status: string;
  startsAt: string;
  managementSource: ManagementSource;
}

/**
 * The current active/candidate deal for a listing, whoever owns it.
 *
 * Deliberately NOT filtered to `management_source = 'automated'`: the caller
 * needs to see a manual deal in order to recognize it and leave it alone. Only
 * `active` and `candidate` are considered at all — `rejected` and `hidden` are
 * moderation decisions that are never read as a deal to act on, regardless of
 * management_source.
 */
export async function findExistingDeal(
  listingId: string
): Promise<ExistingDealRow | null> {
  const { data, error } = await supabaseAdmin
    .from("deals")
    .select("id, status, starts_at, management_source")
    .eq("listing_id", listingId)
    .in("status", ["active", "candidate"])
    .order("detected_at", { ascending: false })
    .limit(1);

  if (error) {
    fail("deal lookup failed", error);
  }

  const rows = (data ?? []) as Array<{
    id: string;
    status: string;
    starts_at: string;
    management_source: ManagementSource;
  }>;

  if (rows.length === 0) {
    return null;
  }

  return {
    id: rows[0].id,
    status: rows[0].status,
    startsAt: rows[0].starts_at,
    managementSource: rows[0].management_source,
  };
}

export interface QualifyingDealInput {
  listingId: string;
  status: Extract<ManagedDealStatus, "active" | "candidate">;
  score: number;
  currentPrice: number;
  referencePrice: number;
  savingsAmount: number;
  discountPercent: number;
  reason: DealReason;
}

/**
 * Writes a qualifying deal. Returns the resulting deal's id — the existing
 * row's id when updated in place, or the freshly generated id when
 * inserted — so a caller can act on exactly which deal just qualified (see
 * src/deals/evaluate.ts's automatic social-queueing integration, which
 * needs to know the resulting id without a wasteful extra read).
 *
 * Callers must only pass an `existing` row that is either null or already
 * `management_source = 'automated'` — the manual/automated decision is made
 * once, by the caller, before either branch below runs. This function still
 * refuses to touch a manual row rather than trusting that contract blindly.
 *
 * An existing managed deal is UPDATED in place, which preserves `detected_at`,
 * `starts_at` and `created_at` — the deal's identity as a moment in time —
 * while refreshing the evaluated figures. A new row is inserted only when the
 * listing has no active or candidate deal, and is explicitly stamped
 * `management_source = 'automated'` rather than relying on the column default.
 *
 * `expires_at` is cleared: the deal is qualifying again, so it is not expired,
 * and no arbitrary future expiry is invented.
 */
export async function upsertQualifyingDeal(
  input: QualifyingDealInput,
  existing: ExistingDealRow | null
): Promise<string> {
  if (existing && existing.managementSource === "manual") {
    fail(
      "deal update refused",
      "refusing to write an automated evaluation onto a manually managed deal"
    );
  }

  const now = new Date().toISOString();

  const evaluated = {
    status: input.status,
    score: input.score,
    current_price: input.currentPrice,
    reference_price: input.referencePrice,
    savings_amount: input.savingsAmount,
    discount_percent: input.discountPercent,
    reason: input.reason,
    expires_at: null,
    last_evaluated_at: now,
    updated_at: now,
  };

  if (existing) {
    const { error } = await supabaseAdmin
      .from("deals")
      .update(evaluated)
      .eq("id", existing.id);

    if (error) {
      fail("deal update failed", error);
    }

    return existing.id;
  }

  const { data, error } = await supabaseAdmin
    .from("deals")
    .insert({
      listing_id: input.listingId,
      detected_at: now,
      starts_at: now,
      management_source: "automated" satisfies ManagementSource,
      ...evaluated,
    })
    .select("id")
    .single();

  if (!error) {
    return (data as { id: string }).id;
  }

  // `deals_one_active_per_listing` is a partial unique index on active deals,
  // not scoped to management_source. A concurrent insert is recovered by
  // re-reading the winner — but if that winner turns out to be a manual deal
  // (a genuinely rare race: an admin took ownership between our lookup and our
  // insert), it must not be overwritten. That is surfaced as a failure for
  // this listing rather than either silently overwriting it or silently
  // mis-reporting this listing as evaluated.
  if (isUniqueViolation(error)) {
    const winner = await findExistingDeal(input.listingId);

    if (winner && winner.managementSource === "automated") {
      const { error: updateError } = await supabaseAdmin
        .from("deals")
        .update(evaluated)
        .eq("id", winner.id);

      if (!updateError) {
        return winner.id;
      }

      fail("deal update after conflict failed", updateError);
    }

    if (winner && winner.managementSource === "manual") {
      fail(
        "deal insert conflict",
        "listing was concurrently taken over by a manual deal"
      );
    }
  }

  fail("deal insert failed", error);
}

/**
 * Retires an automated deal whose listing no longer qualifies.
 *
 * Callers must only pass an automated `deal` — see upsertQualifyingDeal for the
 * same reasoning. This still refuses a manual row defensively rather than
 * trusting that contract blindly.
 *
 * `score` and `reason` are left untouched: they record why the deal was a deal,
 * and that history is worth keeping. Expired rows are never deleted.
 */
export async function expireDeal(deal: ExistingDealRow): Promise<void> {
  if (deal.managementSource === "manual") {
    fail(
      "deal expiry refused",
      "refusing to let automatic evaluation expire a manually managed deal"
    );
  }

  const now = new Date().toISOString();

  // `deals_expires_after_starts` allows expires_at >= starts_at (migration
  // 0004 relaxed it from strictly greater than), so an evaluation landing in
  // the same instant as the deal's starts_at no longer needs special-casing.
  const { error } = await supabaseAdmin
    .from("deals")
    .update({
      status: "expired",
      expires_at: now,
      last_evaluated_at: now,
      updated_at: now,
    })
    .eq("id", deal.id);

  if (error) {
    fail("deal expiry failed", error);
  }
}
