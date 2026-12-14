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
    .select("id, marketplace_id, current_price, rating, review_count, marketplace:marketplaces ( slug )")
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
    marketplace: { slug: string } | Array<{ slug: string }> | null;
  }>;

  return rows.map((row) => ({
    listingId: row.id,
    marketplaceId: row.marketplace_id,
    marketplaceSlug: (Array.isArray(row.marketplace) ? row.marketplace[0]?.slug : row.marketplace?.slug) ?? null,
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

// -----------------------------------------------------------------------------
// Website deal verification (Phase 6) — reads/writes ADDED to the existing
// deals repository, never a second table. See src/deals/verify-website-candidate.ts
// for the orchestration that uses these.
// -----------------------------------------------------------------------------

/**
 * Everything verifyWebsiteDealCandidate() needs about ONE candidate deal,
 * loaded fresh (never trusted from a stale admin page render). Returns null
 * when the deal doesn't exist, its listing chain doesn't resolve, or the
 * listing has no `data_sources` row at all (should not happen for a
 * web-crawl-sourced listing, but this function never assumes it).
 *
 * The literal `"web-crawl"` mirrors the same soft-coupling already used by
 * loadWebCrawlMarketplaceIds() above — kept in sync by each module's own
 * tests, not a shared import, so src/deals/* never depends on the retailer
 * onboarding feature module.
 */
export interface WebsiteCandidateForVerification {
  dealId: string;
  dealStatus: string;
  managementSource: ManagementSource;
  /** Passed straight through to expireDeal() (ExistingDealRow.startsAt) if verification determines the price has recovered — expireDeal() itself never reads it, but the shared type requires it. */
  dealStartsAt: string;
  dealCurrentPrice: number;
  /** Cheapskit's own previously observed price this candidate was created from — `deals.reference_price`. Never the retailer's RRP. */
  previousObservedPrice: number | null;
  /** Step 1 Part 9/16: the deal's own `reason` jsonb as last written (by createVerifiedWebsiteDealCandidate or an earlier verification pass) — read so a later stage (e.g. patchDealReason) can layer new AI metadata onto it without a caller needing to re-read the row itself. May carry `evidenceType`/`eventType`/`aiVerifier` from candidate creation. */
  dealReason: Record<string, unknown> | null;
  listingId: string;
  listingIsActive: boolean;
  listingTitle: string;
  listingExternalProductId: string;
  listingProductUrl: string;
  listingCurrency: string;
  /** Step 1 Part 27: whether this listing currently has a usable affiliate_url — commercial CONTEXT for the DealJudge only, never a deal-truth signal. */
  affiliateAvailable: boolean;
  rating: number | null;
  reviewCount: number | null;
  marketplaceId: string;
  marketplaceSlug: string;
  marketplaceName: string;
  sourceType: string;
  sourceIsActive: boolean;
  /** `data_sources.id` — Step 1 Part 12's DealJudgeInput.retailer.sourceId. */
  sourceId: string;
  /** `data_sources.configuration` — parsed by the caller via checkWebCrawlSourceReadiness, same as everywhere else this column is read. */
  sourceConfiguration: unknown;
}

interface RawVerificationDealRow {
  id: string;
  status: string;
  management_source: ManagementSource;
  starts_at: string;
  current_price: number | string;
  reference_price: number | string | null;
  reason: Record<string, unknown> | null;
  listing: {
    id: string;
    is_active: boolean;
    title: string;
    external_product_id: string;
    product_url: string;
    affiliate_url: string | null;
    currency: string;
    rating: number | string | null;
    review_count: number | null;
    marketplace: { id: string; slug: string; name: string } | null;
  } | null;
}

interface RawSourceRow {
  id: string;
  source_type: string;
  is_active: boolean;
  configuration: unknown;
}

export async function loadWebsiteCandidateForVerification(
  dealId: string
): Promise<WebsiteCandidateForVerification | null> {
  const { data, error } = await supabaseAdmin
    .from("deals")
    .select(
      `
        id,
        status,
        management_source,
        starts_at,
        current_price,
        reference_price,
        reason,
        listing:listings!inner (
          id,
          is_active,
          title,
          external_product_id,
          product_url,
          affiliate_url,
          currency,
          rating,
          review_count,
          marketplace:marketplaces!inner ( id, slug, name )
        )
      `
    )
    .eq("id", dealId)
    .maybeSingle();

  if (error) {
    fail("verification candidate lookup failed", error);
  }

  if (!data) {
    return null;
  }

  const row = data as unknown as RawVerificationDealRow;

  if (!row.listing || !row.listing.marketplace) {
    return null;
  }

  const { data: sourceData, error: sourceError } = await supabaseAdmin
    .from("data_sources")
    .select("id, source_type, is_active, configuration")
    .eq("marketplace_id", row.listing.marketplace.id)
    .maybeSingle();

  if (sourceError) {
    fail("verification source lookup failed", sourceError);
  }

  if (!sourceData) {
    return null;
  }

  const source = sourceData as RawSourceRow;

  return {
    dealId: row.id,
    dealStatus: row.status,
    managementSource: row.management_source,
    dealStartsAt: row.starts_at,
    dealCurrentPrice: toNumber(row.current_price),
    previousObservedPrice: toNullableNumber(row.reference_price),
    dealReason: row.reason,
    listingId: row.listing.id,
    listingIsActive: row.listing.is_active,
    listingTitle: row.listing.title,
    listingExternalProductId: row.listing.external_product_id,
    listingProductUrl: row.listing.product_url,
    affiliateAvailable: row.listing.affiliate_url !== null,
    listingCurrency: row.listing.currency,
    rating: toNullableNumber(row.listing.rating),
    reviewCount: toNullableNumber(row.listing.review_count),
    marketplaceId: row.listing.marketplace.id,
    marketplaceSlug: row.listing.marketplace.slug,
    marketplaceName: row.listing.marketplace.name,
    sourceType: source.source_type,
    sourceIsActive: source.is_active,
    sourceId: source.id,
    sourceConfiguration: source.configuration,
  };
}

/**
 * The facts promoteVerifiedCandidateToActive() needs to hand to
 * autoQueueSocialCandidatesForActivatedDeals() — the SAME shared social
 * helper evaluateDeals() already calls, reused here rather than duplicated
 * (task item 8/9).
 */
export interface PromotedDealForSocial {
  dealId: string;
  score: number;
  discountPercent: number | null;
  savingsAmount: number | null;
  currentPrice: number;
  referencePrice: number | null;
}

/**
 * Atomically promotes a candidate to `active`, CONDITIONAL on it still being
 * `candidate` AND still `management_source = 'automated'` — the race-safe
 * guard: if an admin manually moderated it (or it was already promoted by a
 * concurrent verification) in the gap between the eligibility read and this
 * write, zero rows match and this returns null rather than overwriting
 * whatever it became. `management_source` stays `'automated'` (never
 * flipped to `'manual'`) so the promoted deal is indistinguishable from a
 * normally-automated activation to the social pipeline — see
 * queue-service.ts's own policy check, which hardcodes
 * `managementSource: "automated"` for exactly this reason.
 *
 * `starts_at` is left untouched — this is a verified CONTINUATION of the
 * existing candidate's own lifecycle, not a new qualifying event (task
 * item 8: "preserve existing deal fields"). `expires_at` is cleared, the
 * same "qualifying again, not expired" convention upsertQualifyingDeal()
 * already uses.
 */
export async function promoteVerifiedCandidateToActive(dealId: string): Promise<PromotedDealForSocial | null> {
  const now = new Date().toISOString();

  const { data, error } = await supabaseAdmin
    .from("deals")
    .update({
      status: "active",
      expires_at: null,
      last_evaluated_at: now,
      updated_at: now,
    })
    .eq("id", dealId)
    .eq("status", "candidate")
    .eq("management_source", "automated" satisfies ManagementSource)
    .select("id, score, discount_percent, savings_amount, current_price, reference_price")
    .maybeSingle();

  if (error) {
    fail("candidate promotion failed", error);
  }

  if (!data) {
    return null;
  }

  const row = data as {
    id: string;
    score: number | string;
    discount_percent: number | string | null;
    savings_amount: number | string | null;
    current_price: number | string;
    reference_price: number | string | null;
  };

  return {
    dealId: row.id,
    score: toNumber(row.score),
    discountPercent: toNullableNumber(row.discount_percent),
    savingsAmount: toNullableNumber(row.savings_amount),
    currentPrice: toNumber(row.current_price),
    referencePrice: toNullableNumber(row.reference_price),
  };
}
