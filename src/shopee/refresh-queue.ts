/**
 * Shopee Priority Refresh Scheduler — DB-only decision layer for
 * `shopee_listing_refresh_state` (supabase/migrations/0029_shopee_refresh_queue.sql,
 * NOT YET APPLIED). This module NEVER fetches Shopee, never calls
 * DeepSeek, never calls Tavily — it only reads already-persisted
 * listings/deals/affiliate_clicks and writes small, bounded, batched
 * updates to the refresh-state table. The actual Shopee price capture
 * remains exactly what it already was: the browser-extension flow,
 * triggered from an admin-authenticated page (src/shopee/analyze.ts,
 * unchanged).
 *
 * Query efficiency (task section 18): every read here is ONE bounded
 * query (or a small fixed number of them) over a candidate set already
 * capped by SHOPEE_REFRESH_ENQUEUE_LIMIT / EXTENSION_CLAIM_MAX_BATCH —
 * never one query per listing, same "bounded candidate set, aggregate in
 * application code" pattern already established by
 * src/lib/admin/analytics/queries.ts and src/lib/admin/monitoring/freshness-queries.ts.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";
import { createSchemaCircuitBreaker, type DbCapabilityStatus } from "@/lib/db/schema-capability";
import {
  backoffMsForFailureCount,
  calculateShopeeRefreshPolicy,
  computeInitialNextRefreshAt,
  computeNextRefreshAt,
  EXTENSION_CLAIM_MAX_BATCH,
  MAX_FAILURE_COUNT,
  SHOPEE_REFRESH_ENQUEUE_LIMIT,
  SHOPEE_REFRESH_PRIORITIES,
  type ShopeeRefreshDecision,
  type ShopeeRefreshPriority,
  type ShopeeRefreshSignals,
} from "@/config/shopee-refresh-policy";

const SHOPEE_MARKETPLACE_SLUG = "shopee";
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const CLAIM_LEASE_MINUTES_MS = 15 * 60 * 1000;

/**
 * Schema-capability circuit breaker for `shopee_listing_refresh_state`
 * (task: "CHEAPSKIT PRODUCTION STABILITY HARDENING" Part 2/6). Once this
 * isolate confirms the table is missing (0029 not applied), every exported
 * function below short-circuits to a cheap, synchronous degraded result —
 * never repeating the listings/deals/affiliate_clicks scan (a real,
 * multi-query scheduler pass) every single cron tick against a table
 * already known not to exist. See src/lib/db/schema-capability.ts and
 * src/lib/observability/usage-events.ts (the original, proven version of
 * this exact pattern for `service_usage_events`/0028).
 */
const schemaCircuitBreaker = createSchemaCircuitBreaker();

/** Read-only capability check other modules (the admin panel, the API route) can use to explain an empty/degraded result rather than guessing. */
export function getShopeeRefreshQueueCapabilityStatus(): "ok" | "schema_missing" {
  return schemaCircuitBreaker.isConfirmedMissing() ? "schema_missing" : "ok";
}

async function loadShopeeMarketplaceId(): Promise<string | null> {
  try {
    const { data, error } = await supabaseAdmin.from("marketplaces").select("id").eq("slug", SHOPEE_MARKETPLACE_SLUG).maybeSingle();

    if (error || !data) {
      return null;
    }

    return (data as { id: string }).id;
  } catch {
    return null;
  }
}

// -----------------------------------------------------------------------------
// Eligible-listing signal loading — ONE bounded fetch per signal source
// -----------------------------------------------------------------------------

interface EligibleListingRow {
  id: string;
  last_seen_at: string | null;
}

/**
 * Every ACTIVE Shopee listing whose product is also active — the base
 * eligibility set (task section 3: "archived/hidden/inactive/irrelevant
 * listing -> do not enqueue"). Bounded defensively at a generous cap; this
 * codebase's own audited catalogue size is small (275 listings total
 * across all sources at the time of writing), so this is not remotely
 * close to being reached today, and exists purely so a future much larger
 * catalogue can never turn this into an unbounded scan.
 */
const MAX_ELIGIBLE_LISTINGS_SCAN = 5000;

async function loadEligibleShopeeListings(marketplaceId: string): Promise<EligibleListingRow[]> {
  const { data, error } = await supabaseAdmin
    .from("listings")
    .select("id, last_seen_at, product:products!inner(status)")
    .eq("marketplace_id", marketplaceId)
    .eq("is_active", true)
    .eq("product.status", "active")
    .limit(MAX_ELIGIBLE_LISTINGS_SCAN);

  if (error) {
    console.error("[shopee-refresh] eligible-listings query failed:", error.message);

    return [];
  }

  return ((data ?? []) as unknown as EligibleListingRow[]).map((row) => ({ id: row.id, last_seen_at: row.last_seen_at }));
}

/** One batched query for active-deal presence across ALL candidate listing ids — never one query per listing. */
async function loadActiveDealListingIds(listingIds: string[]): Promise<Set<string>> {
  if (listingIds.length === 0) return new Set();

  const { data, error } = await supabaseAdmin.from("deals").select("listing_id").eq("status", "active").in("listing_id", listingIds);

  if (error) {
    console.error("[shopee-refresh] active-deal query failed:", error.message);

    return new Set();
  }

  return new Set(((data ?? []) as Array<{ listing_id: string }>).map((row) => row.listing_id));
}

/** One batched query covering the wider 30-day window; the 7-day count is derived in-process from the SAME rows — never a second query. */
async function loadClickCounts(listingIds: string[], now: Date): Promise<Map<string, { count7d: number; count30d: number }>> {
  const counts = new Map<string, { count7d: number; count30d: number }>();

  if (listingIds.length === 0) return counts;

  const thirtyDaysAgo = new Date(now.getTime() - 30 * DAY_MS).toISOString();
  const sevenDaysAgoMs = now.getTime() - 7 * DAY_MS;

  const { data, error } = await supabaseAdmin
    .from("affiliate_clicks")
    .select("listing_id, clicked_at")
    .in("listing_id", listingIds)
    .gte("clicked_at", thirtyDaysAgo)
    .limit(50_000);

  if (error) {
    console.error("[shopee-refresh] click-count query failed:", error.message);

    return counts;
  }

  for (const row of (data ?? []) as Array<{ listing_id: string; clicked_at: string }>) {
    const entry = counts.get(row.listing_id) ?? { count7d: 0, count30d: 0 };

    entry.count30d += 1;

    if (new Date(row.clicked_at).getTime() >= sevenDaysAgoMs) {
      entry.count7d += 1;
    }

    counts.set(row.listing_id, entry);
  }

  return counts;
}

interface ExistingRefreshStateRow {
  listing_id: string;
  next_refresh_at: string;
  queue_status: string;
  failure_count: number;
  priority: ShopeeRefreshPriority;
  refresh_reason: string;
}

async function loadExistingRefreshState(listingIds: string[]): Promise<Map<string, ExistingRefreshStateRow>> {
  const byListingId = new Map<string, ExistingRefreshStateRow>();

  if (listingIds.length === 0) return byListingId;

  const { data, error } = await supabaseAdmin
    .from("shopee_listing_refresh_state")
    .select("listing_id, next_refresh_at, queue_status, failure_count, priority, refresh_reason")
    .in("listing_id", listingIds);

  if (error) {
    if (!schemaCircuitBreaker.observe(error)) {
      console.error("[shopee-refresh] existing refresh-state query failed:", error.message);
    }

    return byListingId;
  }

  for (const row of (data ?? []) as ExistingRefreshStateRow[]) {
    byListingId.set(row.listing_id, row);
  }

  return byListingId;
}

export interface ShopeeRefreshCandidate {
  listingId: string;
  lastSeenAt: string | null;
  decision: ShopeeRefreshDecision;
  /**
   * The EFFECTIVE next_refresh_at to use for due/sort decisions this tick.
   * For a brand-new listing: the deterministic hash-stagger offset from
   * `now` (never persisted until the enqueue step's upsert runs — see
   * `isNewRow`). For an existing, idle row: the PERSISTED value, unless
   * priority escalation (see `needsPolicyUpdate`) moves it earlier — NEVER
   * later. For a pending/claimed/user_action_required row: always exactly
   * the persisted value, untouched — a job already in flight or frozen for
   * manual action is never rescheduled out from under it.
   */
  nextRefreshAt: Date;
  isNewRow: boolean;
  existingQueueStatus: string | null;
  /**
   * True when this existing, idle row's stored priority/refresh_reason/
   * next_refresh_at no longer match what the CURRENT signals would produce
   * — i.e. a policy recalculation actually changed something (task section
   * 9: priority escalation). Always false for new rows (nothing stored
   * yet) and for non-idle rows (never perturbed mid-flight/frozen).
   */
  needsPolicyUpdate: boolean;
}

/**
 * Computes the current policy decision + next_refresh_at for EVERY
 * eligible Shopee listing — shared by the enqueue step and the read-only
 * diagnostic simulation (task section 21), so both use the exact same
 * signals/policy function (never duplicated logic).
 *
 * Initial-stagger persistence (task section 8): a listing's `next_refresh_at`
 * is calculated via the hash stagger EXACTLY ONCE — the very first tick
 * that ever sees it (no `shopee_listing_refresh_state` row yet). Every
 * later tick reads the row `enqueueDueShopeeRefreshes` already persisted
 * for it (via `loadExistingRefreshState`) instead of recomputing, so the
 * schedule can never slide forward tick over tick. See
 * refresh-queue.test.ts's "M: initial stagger does not slide forward
 * across repeated ticks" for the direct regression proof.
 */
async function computeAllShopeeRefreshCandidates(now: Date): Promise<ShopeeRefreshCandidate[]> {
  // Cost guard (task Part 6/7): skip the ENTIRE listings/deals/clicks scan
  // on every later cron tick once the table is confirmed missing — this is
  // the expensive part of the pass, not just the final write.
  if (schemaCircuitBreaker.isConfirmedMissing()) {
    return [];
  }

  const marketplaceId = await loadShopeeMarketplaceId();

  if (!marketplaceId) {
    return [];
  }

  const listings = await loadEligibleShopeeListings(marketplaceId);

  if (listings.length === 0) {
    return [];
  }

  const listingIds = listings.map((listing) => listing.id);

  const [activeDealIds, clickCounts, existingState] = await Promise.all([
    loadActiveDealListingIds(listingIds),
    loadClickCounts(listingIds, now),
    loadExistingRefreshState(listingIds),
  ]);

  return listings.map((listing) => {
    const clicks = clickCounts.get(listing.id) ?? { count7d: 0, count30d: 0 };
    const signals: ShopeeRefreshSignals = {
      isEligible: true,
      hasActiveDeal: activeDealIds.has(listing.id),
      recentClickCount7d: clicks.count7d,
      recentClickCount30d: clicks.count30d,
    };
    const decision = calculateShopeeRefreshPolicy(signals);
    const existing = existingState.get(listing.id) ?? null;

    if (!existing) {
      // First-ever encounter: compute the deterministic stagger ONCE. Not
      // persisted here — enqueueDueShopeeRefreshes's batched upsert does
      // that — but the value computed here IS what gets persisted this
      // same tick, so there is no separate "calculate, then calculate
      // differently at write time" gap.
      return {
        listingId: listing.id,
        lastSeenAt: listing.last_seen_at,
        decision,
        nextRefreshAt: computeInitialNextRefreshAt(listing.id, decision, now),
        isNewRow: true,
        existingQueueStatus: null,
        needsPolicyUpdate: false,
      };
    }

    const storedNextRefreshAt = new Date(existing.next_refresh_at);

    // Priority escalation (task section 9): only ever considered for an
    // IDLE row (never a pending/claimed job already in flight, never a
    // frozen user_action_required row). The candidate "if refreshed under
    // today's priority, starting now" time is `now + today's cadence` —
    // deliberately NOT `computeNextRefreshAt(lastSeenAt, decision)` (that
    // formula is only meaningful right after a fresh observation; reusing
    // it here against a possibly old, unchanged `lastSeenAt` would make an
    // already-cold listing's cadence-from-observation drift further into
    // the past every tick and falsely look like a fresh escalation even
    // when nothing actually changed). Because `now` only ever increases,
    // `now + cadence` is monotonically non-decreasing tick over tick, so
    // once `effectiveNextRefreshAt` has settled on the stored value it can
    // never be displaced again without a REAL priority increase — no
    // flip-flopping, and a priority decrease can never push already-
    // scheduled (possibly already-overdue) work later, since an overdue
    // stored time is always earlier than any `now + cadence` candidate.
    if (existing.queue_status !== "idle") {
      return {
        listingId: listing.id,
        lastSeenAt: listing.last_seen_at,
        decision,
        nextRefreshAt: storedNextRefreshAt,
        isNewRow: false,
        existingQueueStatus: existing.queue_status,
        needsPolicyUpdate: false,
      };
    }

    const candidateNextRefreshAt = new Date(now.getTime() + decision.cadenceMs);
    const effectiveNextRefreshAt = candidateNextRefreshAt.getTime() < storedNextRefreshAt.getTime() ? candidateNextRefreshAt : storedNextRefreshAt;
    const needsPolicyUpdate = effectiveNextRefreshAt.getTime() !== storedNextRefreshAt.getTime();

    return {
      listingId: listing.id,
      lastSeenAt: listing.last_seen_at,
      // Keep the label in sync ONLY when the schedule itself is actually
      // moving — an unescalated priority relabel with no schedule change
      // is deliberately left for the next genuine event (completion,
      // failure, or a real escalation) to correct, rather than writing on
      // every tick for a value that isn't changing anything observable.
      decision: needsPolicyUpdate
        ? decision
        : { priority: existing.priority, reason: existing.refresh_reason as ShopeeRefreshDecision["reason"], cadenceMs: decision.cadenceMs },
      nextRefreshAt: effectiveNextRefreshAt,
      isNewRow: false,
      existingQueueStatus: existing.queue_status,
      needsPolicyUpdate,
    };
  });
}

// -----------------------------------------------------------------------------
// Enqueue step — the cron-tick DB-only work (task section 8)
// -----------------------------------------------------------------------------

/**
 * Does `shopee_listing_refresh_state` exist? "schema_missing" only for a genuine missing-table/column error; any other
 * outcome (including an unrelated DB error) is "ok" so a transient failure never silently disables the feature — the
 * normal pass then surfaces it through its own existing error handling.
 */
async function probeRefreshStateCapability(): Promise<"ok" | "schema_missing"> {
  try {
    const { error } = await supabaseAdmin.from("shopee_listing_refresh_state").select("listing_id").limit(1);

    if (error && schemaCircuitBreaker.observe(error)) {
      return "schema_missing";
    }
  } catch (error) {
    if (schemaCircuitBreaker.observe(error)) {
      return "schema_missing";
    }
  }

  return "ok";
}

export interface EnqueueShopeeRefreshesResult {
  status: "ok" | "error" | "schema_missing";
  dueCount: number;
  enqueuedCount: number;
  newRowsCreated: number;
  /** Existing, idle rows whose priority/reason/next_refresh_at were escalated this tick (task section 9) — always 0 unless a real signal change occurred. */
  escalatedCount: number;
}

const PRIORITY_RANK: Record<ShopeeRefreshPriority, number> = { P1: 0, P2: 1, P3: 2, P4: 3 };

/**
 * ONE cron-tick step (task section 8): finds due listings, recalculates
 * priority, and enqueues only a bounded number — never fetches Shopee,
 * never calls DeepSeek/Tavily. Upserts are done in a SMALL number of
 * batched writes (one upsert for brand-new rows, one update pass for
 * due-and-changed existing rows), never one write per listing.
 */
export async function enqueueDueShopeeRefreshes(now: Date = new Date()): Promise<EnqueueShopeeRefreshesResult> {
  if (schemaCircuitBreaker.isConfirmedMissing()) {
    return { status: "schema_missing", dueCount: 0, enqueuedCount: 0, newRowsCreated: 0, escalatedCount: 0 };
  }

  // Optional capability (migration 0029 is NOT a release blocker): ONE cheap probe BEFORE the listings/deals/clicks scan
  // and any write. A fresh isolate has no memory of an earlier miss, so without this a missing table cost ~6 requests
  // (the scan plus a doomed upsert) and an error log on every slot. With it: one request, no write, no error.
  if ((await probeRefreshStateCapability()) === "schema_missing") {
    return { status: "schema_missing", dueCount: 0, enqueuedCount: 0, newRowsCreated: 0, escalatedCount: 0 };
  }

  try {
    const candidates = await computeAllShopeeRefreshCandidates(now);

    const newRows = candidates.filter((candidate) => candidate.isNewRow);
    const dueExisting = candidates.filter(
      (candidate) => !candidate.isNewRow && candidate.nextRefreshAt.getTime() <= now.getTime() && candidate.existingQueueStatus === "idle"
    );
    const dueNew = newRows.filter((candidate) => candidate.nextRefreshAt.getTime() <= now.getTime());

    // Brand-new rows: one batched upsert (never one insert per listing).
    if (newRows.length > 0) {
      const nowIso = now.toISOString();
      const payload = newRows.map((candidate) => ({
        listing_id: candidate.listingId,
        priority: candidate.decision.priority,
        refresh_reason: candidate.decision.reason,
        next_refresh_at: candidate.nextRefreshAt.toISOString(),
        queue_status: "idle",
        updated_at: nowIso,
      }));

      const { error } = await supabaseAdmin.from("shopee_listing_refresh_state").upsert(payload, { onConflict: "listing_id" });

      if (error && !schemaCircuitBreaker.observe(error)) {
        console.error("[shopee-refresh] initial refresh-state upsert failed:", error.message);
      }
    }

    // Priority escalation (task section 9) — bounded to only the existing,
    // idle rows whose recalculated priority/reason/next_refresh_at
    // actually changed (never the whole eligible set, never a write per
    // tick for unchanged rows). ONE batched upsert, run BEFORE the due-
    // enqueue update below so a candidate that both escalates AND becomes
    // due this same tick ends up with its up-to-date priority/reason
    // persisted, not the stale value from whenever its row was created.
    const escalated = candidates.filter((candidate) => !candidate.isNewRow && candidate.needsPolicyUpdate);

    if (escalated.length > 0) {
      const nowIso = now.toISOString();
      const escalationPayload = escalated.map((candidate) => ({
        listing_id: candidate.listingId,
        priority: candidate.decision.priority,
        refresh_reason: candidate.decision.reason,
        next_refresh_at: candidate.nextRefreshAt.toISOString(),
        queue_status: "idle", // escalation only ever touches idle rows — see computeAllShopeeRefreshCandidates
        updated_at: nowIso,
      }));

      const { error } = await supabaseAdmin.from("shopee_listing_refresh_state").upsert(escalationPayload, { onConflict: "listing_id" });

      if (error) {
        console.error("[shopee-refresh] priority escalation upsert failed:", error.message);
      }
    }

    const dueCandidates = [...dueExisting, ...dueNew]
      .sort((a, b) => {
        const rankDiff = PRIORITY_RANK[a.decision.priority] - PRIORITY_RANK[b.decision.priority];

        if (rankDiff !== 0) return rankDiff;

        const dueDiff = a.nextRefreshAt.getTime() - b.nextRefreshAt.getTime();

        if (dueDiff !== 0) return dueDiff;

        return (a.lastSeenAt ?? "").localeCompare(b.lastSeenAt ?? "");
      })
      .slice(0, SHOPEE_REFRESH_ENQUEUE_LIMIT);

    if (dueCandidates.length > 0) {
      const nowIso = now.toISOString();

      const { error } = await supabaseAdmin
        .from("shopee_listing_refresh_state")
        .update({ queue_status: "pending", last_queued_at: nowIso, updated_at: nowIso })
        .in(
          "listing_id",
          dueCandidates.map((candidate) => candidate.listingId)
        )
        .eq("queue_status", "idle"); // defensive — never re-enqueue a row another process already claimed since we read it

      if (error) {
        console.error("[shopee-refresh] enqueue update failed:", error.message);

        return {
          status: "error",
          dueCount: dueExisting.length + dueNew.length,
          enqueuedCount: 0,
          newRowsCreated: newRows.length,
          escalatedCount: escalated.length,
        };
      }
    }

    return {
      status: "ok",
      dueCount: dueExisting.length + dueNew.length,
      enqueuedCount: dueCandidates.length,
      newRowsCreated: newRows.length,
      escalatedCount: escalated.length,
    };
  } catch (error) {
    console.error("[shopee-refresh] enqueue pass threw:", error);

    return { status: "error", dueCount: 0, enqueuedCount: 0, newRowsCreated: 0, escalatedCount: 0 };
  }
}

// -----------------------------------------------------------------------------
// Claim / lease (task section 11)
// -----------------------------------------------------------------------------

export interface ClaimedShopeeRefreshJob {
  listingId: string;
  productUrl: string | null;
  productName: string;
  priority: ShopeeRefreshPriority;
  reason: string;
  lastObservedAt: string | null;
}

export interface ClaimShopeeRefreshJobsResult {
  status: "ok" | "unavailable";
  /** Only present when status === "unavailable" — task Part 2: "POST claim returns structured feature-unavailable response, NOT an unexplained 503." */
  reason?: DbCapabilityStatus;
  jobs: ClaimedShopeeRefreshJob[];
}

function unavailableClaimResult(reason: DbCapabilityStatus): ClaimShopeeRefreshJobsResult {
  return { status: "unavailable", reason, jobs: [] };
}

/**
 * Atomic-enough claim (task section 11/18: "use atomic database behavior
 * where possible"). Step 1 reaps any expired lease back to 'pending' (a
 * bounded UPDATE, same technique as src/operations/scheduler/claim.ts's
 * own conditional-update pattern). Step 2 selects a small candidate batch,
 * then claims it with an UPDATE ... WHERE queue_status = 'pending' guard —
 * Postgres row-level locking means two concurrent claims can never both
 * win the same row: whichever UPDATE's WHERE clause matches first wins it,
 * the other affects zero rows for that id.
 *
 * Always resolves to a STRUCTURED result, never throws — a caller (the
 * POST route) can therefore always return a clean, explained response
 * instead of an unexplained 503, whether zero jobs were found because
 * nothing is due, or because the underlying table doesn't exist yet.
 */
export async function claimShopeeRefreshJobs(batchSize: number, now: Date = new Date()): Promise<ClaimShopeeRefreshJobsResult> {
  const boundedBatchSize = Math.max(1, Math.min(batchSize, EXTENSION_CLAIM_MAX_BATCH));

  if (schemaCircuitBreaker.isConfirmedMissing()) {
    return unavailableClaimResult("FEATURE_SCHEMA_MISSING");
  }

  try {
    const nowIso = now.toISOString();

    // Reap expired claims.
    const reapResult = await supabaseAdmin
      .from("shopee_listing_refresh_state")
      .update({ queue_status: "pending", updated_at: nowIso })
      .eq("queue_status", "claimed")
      .lt("claim_expires_at", nowIso);

    if (reapResult.error && schemaCircuitBreaker.observe(reapResult.error)) {
      return unavailableClaimResult("FEATURE_SCHEMA_MISSING");
    }

    const { data: candidateRows, error: candidateError } = await supabaseAdmin
      .from("shopee_listing_refresh_state")
      .select("listing_id, priority, refresh_reason")
      .eq("queue_status", "pending")
      .order("priority", { ascending: true })
      .order("next_refresh_at", { ascending: true })
      .limit(boundedBatchSize);

    if (candidateError) {
      if (schemaCircuitBreaker.observe(candidateError)) {
        return unavailableClaimResult("FEATURE_SCHEMA_MISSING");
      }

      console.error("[shopee-refresh] claim candidate query failed:", candidateError.message);

      return { status: "ok", jobs: [] };
    }

    if (!candidateRows || candidateRows.length === 0) {
      return { status: "ok", jobs: [] };
    }

    const candidateListingIds = (candidateRows as Array<{ listing_id: string }>).map((row) => row.listing_id);
    const claimExpiresAt = new Date(now.getTime() + CLAIM_LEASE_MINUTES_MS).toISOString();

    const { data: claimedRows, error: claimError } = await supabaseAdmin
      .from("shopee_listing_refresh_state")
      .update({ queue_status: "claimed", claimed_at: nowIso, claim_expires_at: claimExpiresAt, updated_at: nowIso })
      .in("listing_id", candidateListingIds)
      .eq("queue_status", "pending") // the atomic guard — a row already claimed by a concurrent request is silently skipped
      .select("listing_id, priority, refresh_reason");

    if (claimError || !claimedRows || claimedRows.length === 0) {
      if (claimError) console.error("[shopee-refresh] claim update failed:", claimError.message);

      return { status: "ok", jobs: [] };
    }

    const claimedListingIds = (claimedRows as Array<{ listing_id: string; priority: string; refresh_reason: string }>).map((row) => row.listing_id);

    const { data: listingRows, error: listingError } = await supabaseAdmin
      .from("listings")
      .select("id, product_url, last_seen_at, product:products(name)")
      .in("id", claimedListingIds);

    if (listingError) {
      console.error("[shopee-refresh] claimed-listing detail query failed:", listingError.message);
    }

    const detailById = new Map(
      ((listingRows ?? []) as unknown as Array<{ id: string; product_url: string | null; last_seen_at: string | null; product: { name: string } | null }>).map(
        (row) => [row.id, row]
      )
    );

    const jobs = (claimedRows as Array<{ listing_id: string; priority: string; refresh_reason: string }>).map((row) => {
      const detail = detailById.get(row.listing_id);

      return {
        listingId: row.listing_id,
        productUrl: detail?.product_url ?? null,
        productName: detail?.product?.name ?? "Unknown product",
        priority: row.priority as ShopeeRefreshPriority,
        reason: row.refresh_reason,
        lastObservedAt: detail?.last_seen_at ?? null,
      };
    });

    return { status: "ok", jobs };
  } catch (error) {
    if (schemaCircuitBreaker.observe(error)) {
      return unavailableClaimResult("FEATURE_SCHEMA_MISSING");
    }

    console.error("[shopee-refresh] claim pass threw:", error);

    return { status: "ok", jobs: [] };
  }
}

// -----------------------------------------------------------------------------
// Completion / failure (task section 12/13)
// -----------------------------------------------------------------------------

/** Re-derives the signals for ONE listing (used only on completion, a single, already-rare event — never part of the bounded batch scan above). */
async function computeSingleListingDecision(listingId: string, now: Date): Promise<ShopeeRefreshDecision | null> {
  const [dealResult, clickResult] = await Promise.all([
    supabaseAdmin.from("deals").select("id").eq("listing_id", listingId).eq("status", "active").limit(1),
    supabaseAdmin
      .from("affiliate_clicks")
      .select("clicked_at")
      .eq("listing_id", listingId)
      .gte("clicked_at", new Date(now.getTime() - 30 * DAY_MS).toISOString())
      .limit(5000),
  ]);

  if (dealResult.error || clickResult.error) {
    return null;
  }

  const hasActiveDeal = (dealResult.data ?? []).length > 0;
  const sevenDaysAgoMs = now.getTime() - 7 * DAY_MS;
  const clicks = (clickResult.data ?? []) as Array<{ clicked_at: string }>;
  const count7d = clicks.filter((row) => new Date(row.clicked_at).getTime() >= sevenDaysAgoMs).length;

  return calculateShopeeRefreshPolicy({ isEligible: true, hasActiveDeal, recentClickCount7d: count7d, recentClickCount30d: clicks.length });
}

/**
 * Reuses the successful existing Shopee ingestion boundary (task section
 * 12) — called ONCE, right after `runShopeeDealPipeline` persists a fresh
 * observation, never requiring an admin to manually mark anything
 * complete. Best-effort: never throws, so a refresh-state hiccup can never
 * break the actual capture/pipeline it hooks into.
 */
export async function completeShopeeRefreshJob(listingId: string, now: Date = new Date()): Promise<void> {
  if (schemaCircuitBreaker.isConfirmedMissing()) {
    return;
  }

  try {
    const decision = await computeSingleListingDecision(listingId, now);
    const nowIso = now.toISOString();
    const nextRefreshAt = decision ? computeNextRefreshAt(now, decision).toISOString() : new Date(now.getTime() + 24 * HOUR_MS).toISOString();

    const update: Record<string, unknown> = {
      queue_status: "idle",
      last_completed_at: nowIso,
      failure_count: 0,
      next_refresh_at: nextRefreshAt,
      updated_at: nowIso,
    };

    if (decision) {
      update.priority = decision.priority;
      update.refresh_reason = decision.reason;
    }

    const { error } = await supabaseAdmin.from("shopee_listing_refresh_state").update(update).eq("listing_id", listingId);

    if (error) schemaCircuitBreaker.observe(error);
  } catch (error) {
    if (!schemaCircuitBreaker.observe(error)) {
      console.error("[shopee-refresh] completion update threw:", error);
    }
  }
}

export type ShopeeRefreshFailureKind = "transient" | "user_action_required";

/**
 * Bounded backoff on genuine failure (task section 13). Never retries
 * aggressively — the new `next_refresh_at` is always pushed forward by a
 * deterministic backoff, and `queue_status` goes back to 'idle' (so the
 * normal enqueue step picks it up again once due) UNLESS Shopee itself
 * needs login/CAPTCHA/manual intervention, in which case it freezes at
 * 'user_action_required' and is never auto-retried at all — an admin must
 * explicitly clear it (see resetShopeeRefreshUserAction).
 */
export async function recordShopeeRefreshFailure(listingId: string, kind: ShopeeRefreshFailureKind, now: Date = new Date()): Promise<void> {
  if (schemaCircuitBreaker.isConfirmedMissing()) {
    return;
  }

  try {
    const { data, error } = await supabaseAdmin
      .from("shopee_listing_refresh_state")
      .select("failure_count")
      .eq("listing_id", listingId)
      .maybeSingle();

    if (error) {
      if (!schemaCircuitBreaker.observe(error)) {
        console.error("[shopee-refresh] failure lookup failed:", error.message);
      }

      return;
    }

    const currentFailureCount = (data as { failure_count: number } | null)?.failure_count ?? 0;
    const newFailureCount = Math.min(currentFailureCount + 1, MAX_FAILURE_COUNT);
    const nowIso = now.toISOString();

    if (kind === "user_action_required") {
      await supabaseAdmin
        .from("shopee_listing_refresh_state")
        .update({ queue_status: "user_action_required", last_failed_at: nowIso, failure_count: newFailureCount, updated_at: nowIso })
        .eq("listing_id", listingId);

      return;
    }

    const backoffMs = backoffMsForFailureCount(newFailureCount);

    await supabaseAdmin
      .from("shopee_listing_refresh_state")
      .update({
        queue_status: "idle",
        last_failed_at: nowIso,
        failure_count: newFailureCount,
        next_refresh_at: new Date(now.getTime() + backoffMs).toISOString(),
        updated_at: nowIso,
      })
      .eq("listing_id", listingId);
  } catch (error) {
    if (!schemaCircuitBreaker.observe(error)) {
      console.error("[shopee-refresh] failure update threw:", error);
    }
  }
}

/** Admin-only escape hatch — un-freezes a USER_ACTION_REQUIRED row so it re-enters the normal due cycle. */
export async function resetShopeeRefreshUserAction(listingId: string, now: Date = new Date()): Promise<void> {
  const nowIso = now.toISOString();

  await supabaseAdmin
    .from("shopee_listing_refresh_state")
    .update({ queue_status: "idle", failure_count: 0, next_refresh_at: nowIso, updated_at: nowIso })
    .eq("listing_id", listingId)
    .eq("queue_status", "user_action_required");
}

// -----------------------------------------------------------------------------
// Read-only diagnostic simulation (task section 21) — no AI, DB-only
// -----------------------------------------------------------------------------

export interface ShopeeRefreshDemandSimulation {
  dueByPriority: Record<ShopeeRefreshPriority, number>;
  totalDue: number;
  expectedDueNextHour: number;
}

/** "If the scheduler ran right now" — reuses the SAME computeAllShopeeRefreshCandidates as the real enqueue step, so this is never a second, drifting implementation. Read-only: never writes. */
export async function simulateShopeeRefreshDemand(now: Date = new Date()): Promise<ShopeeRefreshDemandSimulation> {
  const candidates = await computeAllShopeeRefreshCandidates(now);
  const dueByPriority: Record<ShopeeRefreshPriority, number> = { P1: 0, P2: 0, P3: 0, P4: 0 };
  let totalDue = 0;
  let expectedDueNextHour = 0;
  const oneHourFromNow = now.getTime() + HOUR_MS;

  for (const candidate of candidates) {
    if (candidate.nextRefreshAt.getTime() <= now.getTime()) {
      dueByPriority[candidate.decision.priority] += 1;
      totalDue += 1;
    } else if (candidate.nextRefreshAt.getTime() <= oneHourFromNow) {
      expectedDueNextHour += 1;
    }
  }

  return { dueByPriority, totalDue, expectedDueNextHour };
}

// -----------------------------------------------------------------------------
// Product Freshness page integration (task section 16) — a single batched
// lookup, never one query per row. The Freshness table already paginates to
// a small page size, so `listingIds` here is always bounded by that page
// size, not by total Shopee listing count.
// -----------------------------------------------------------------------------

export interface ShopeeRefreshStateSummary {
  queueStatus: "idle" | "pending" | "claimed" | "user_action_required";
  priority: ShopeeRefreshPriority | null;
  nextRefreshAt: string | null;
}

/** Keyed by listing_id. Listings with no row yet (never scheduled) are simply absent — callers treat "absent" as "not yet queued." */
export async function loadShopeeRefreshStatesByListingIds(listingIds: string[]): Promise<Map<string, ShopeeRefreshStateSummary>> {
  const result = new Map<string, ShopeeRefreshStateSummary>();

  if (listingIds.length === 0 || schemaCircuitBreaker.isConfirmedMissing()) {
    return result;
  }

  try {
    const { data, error } = await supabaseAdmin
      .from("shopee_listing_refresh_state")
      .select("listing_id, queue_status, priority, next_refresh_at")
      .in("listing_id", listingIds);

    if (error) {
      schemaCircuitBreaker.observe(error);

      return result;
    }

    if (!data) {
      return result;
    }

    for (const row of data as Array<{ listing_id: string; queue_status: string; priority: string | null; next_refresh_at: string | null }>) {
      result.set(row.listing_id, {
        queueStatus: row.queue_status as ShopeeRefreshStateSummary["queueStatus"],
        priority: row.priority as ShopeeRefreshPriority | null,
        nextRefreshAt: row.next_refresh_at,
      });
    }

    return result;
  } catch (error) {
    console.error("[shopee-refresh] loadShopeeRefreshStatesByListingIds threw unexpectedly:", error);

    return result;
  }
}

/** Product Freshness page wording (task section 16) — never says "Automatically Refreshed"; the browser extension remains required in every case. */
export function shopeeRefreshQueueDisplayLabel(state: ShopeeRefreshStateSummary | undefined): string {
  if (!state) {
    return "Refresh Due";
  }

  switch (state.queueStatus) {
    case "pending":
      return "Queued for Browser Refresh";
    case "claimed":
      return "Browser Refresh In Progress";
    case "user_action_required":
      return "Manual Action Required";
    case "idle":
    default:
      return "Refresh Due";
  }
}

export { SHOPEE_REFRESH_PRIORITIES };
export type { ShopeeRefreshDecision, ShopeeRefreshPriority };
