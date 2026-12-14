/**
 * All database access for the ingestion engine.
 *
 * Server-only: everything here goes through `supabaseAdmin`, which holds the
 * service-role key. Nothing in this module may be imported from a client
 * component.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";
import { createProductSlug } from "@/lib/slug";
import { findCanonicalProductCandidates } from "@/catalog/product-identity/candidates";
import { logProductIdentityResolution } from "@/catalog/product-identity/log";
import { resolveCanonicalProductIdentity } from "@/catalog/product-identity/resolve-canonical-product-identity";
import { normalizeProductIdentity } from "@/catalog/product-identity/tokens";

import type { ImportRunCounters, ImportRunStatus, ValidatedListing } from "./types";

/** Postgres unique-violation. Signals that a concurrent run won the insert. */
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

/**
 * Best-effort slug for merchant display purposes only. `merchants.slug` has
 * no unique constraint, so this is not a key — do not reuse this for
 * `products.slug`, which is a permanent, unique public URL (see
 * src/lib/slug.ts's `createProductSlug` for that).
 */
function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

// -----------------------------------------------------------------------------
// Data sources and import runs
// -----------------------------------------------------------------------------

export interface DataSourceRow {
  id: string;
  slug: string;
  isActive: boolean;
}

export async function findDataSource(
  slug: string
): Promise<DataSourceRow | null> {
  const { data, error } = await supabaseAdmin
    .from("data_sources")
    .select("id, slug, is_active")
    .eq("slug", slug)
    .maybeSingle();

  if (error) {
    fail("data source lookup failed", error);
  }

  if (!data) {
    return null;
  }

  const row = data as { id: string; slug: string; is_active: boolean };

  return { id: row.id, slug: row.slug, isActive: row.is_active };
}

/**
 * Opens a run in the `running` state. `heartbeat_at` is stamped immediately
 * (a run is alive from the instant it exists) and `cancellation_requested_at`
 * is explicitly cleared, even though NULL is already the column default —
 * see supabase/migrations/0008_import_run_control.sql.
 */
export async function createImportRun(dataSourceId: string, metadata?: Record<string, unknown>): Promise<string> {
  const nowIso = new Date().toISOString();

  const { data, error } = await supabaseAdmin
    .from("import_runs")
    .insert({
      data_source_id: dataSourceId,
      status: "running" satisfies ImportRunStatus,
      started_at: nowIso,
      heartbeat_at: nowIso,
      cancellation_requested_at: null,
      ...(metadata ? { metadata } : {}),
    })
    .select("id")
    .single();

  if (error || !data) {
    fail("import run creation failed", error ?? "no row returned");
  }

  return (data as { id: string }).id;
}

/**
 * Opens a run in the `queued` state — nothing has started yet. Used only by
 * the Website "Collect Products" manual-request flow
 * (src/operations/retailers/collect-runner.ts): the admin action creates
 * this row and returns immediately, without ever fetching a retailer page
 * itself. A later background scheduler tick claims it (see
 * claimQueuedImportRun below) and drives it through the exact same
 * runIngestion() engine every other source uses.
 *
 * `heartbeat_at` is left null — no worker has touched this run yet.
 * src/operations/imports/stale.ts already falls back to `started_at` for a
 * `queued` row regardless of heartbeat, so this is not a gap: a queued
 * request that nobody claims for 30+ minutes (e.g. a broken Cron Trigger)
 * still surfaces as stale, recoverable via the existing Recover Stuck Run
 * admin action.
 */
export async function createQueuedImportRun(dataSourceId: string): Promise<string> {
  const nowIso = new Date().toISOString();

  const { data, error } = await supabaseAdmin
    .from("import_runs")
    .insert({
      data_source_id: dataSourceId,
      status: "queued" satisfies ImportRunStatus,
      started_at: nowIso,
      heartbeat_at: null,
      cancellation_requested_at: null,
    })
    .select("id")
    .single();

  if (error || !data) {
    fail("queued import run creation failed", error ?? "no row returned");
  }

  return (data as { id: string }).id;
}

/**
 * Atomically promotes a `queued` row to `running`, stamping the ACTUAL
 * processing start time (never the earlier moment the admin requested it —
 * `started_at`/`heartbeat_at` both move forward to now, matching what
 * createImportRun stamps for a fresh row). Returns `false` (not an error)
 * when the row no longer matches — already claimed by a concurrent
 * invocation, or an admin cancelled/recovered the request in the meantime —
 * the same "zero rows matched, safely no-op" pattern finishImportRun below
 * already uses. Callers must treat `false` as "skip, someone else has it",
 * never as a failure of the underlying request.
 */
export async function claimQueuedImportRun(runId: string): Promise<boolean> {
  const nowIso = new Date().toISOString();

  try {
    const { data, error } = await supabaseAdmin
      .from("import_runs")
      .update({
        status: "running" satisfies ImportRunStatus,
        started_at: nowIso,
        heartbeat_at: nowIso,
      })
      .eq("id", runId)
      .eq("status", "queued" satisfies ImportRunStatus)
      .select("id");

    if (error) {
      console.error("[ingestion] queued run claim failed:", error.message);

      return false;
    }

    return (data ?? []).length > 0;
  } catch (error) {
    console.error("[ingestion] queued run claim threw:", error);

    return false;
  }
}

/**
 * Website chunked-collection progress, durably stored in `import_runs.metadata`
 * (an existing, previously-unused `jsonb` column — no migration needed).
 * `cursor` is how many product pages prior chunks of this run have already
 * examined; `total` is the planned target this run is working toward
 * (already capped at MAX_PRODUCT_PAGES_PER_MONITORING_RUN by the caller).
 */
export interface WebsiteCollectionProgress {
  cursor: number;
  total: number;
}

const METADATA_CURSOR_KEY = "websiteCursor";
const METADATA_TOTAL_KEY = "websiteTotal";

/**
 * Exported (not just used internally) so src/operations/imports/recovery.ts
 * can recognize a resumable chunked website collection without duplicating
 * this parsing — see recoverStuckRun's own doc there.
 */
export function toWebsiteCollectionProgress(metadata: unknown): WebsiteCollectionProgress | null {
  if (metadata === null || typeof metadata !== "object") {
    return null;
  }

  const record = metadata as Record<string, unknown>;
  const cursor = record[METADATA_CURSOR_KEY];
  const total = record[METADATA_TOTAL_KEY];

  if (typeof cursor !== "number" || typeof total !== "number" || !Number.isFinite(cursor) || !Number.isFinite(total)) {
    return null;
  }

  return { cursor, total };
}

/**
 * Reads a resumed run's chunked-collection progress, if any — called only
 * when `options.existingRunId` is set AND the resolved adapter reports
 * `chunked: true` (see run-source.ts). Returns null for a run with no
 * recognizable progress metadata (a brand-new run, or one predating this
 * feature) — the caller treats that as cursor 0.
 */
export async function loadImportRunProgress(runId: string): Promise<WebsiteCollectionProgress | null> {
  try {
    const { data, error } = await supabaseAdmin.from("import_runs").select("metadata").eq("id", runId).maybeSingle();

    if (error) {
      console.error("[ingestion] import run progress lookup failed:", error.message);

      return null;
    }

    if (!data) {
      return null;
    }

    return toWebsiteCollectionProgress((data as { metadata: unknown }).metadata);
  } catch (error) {
    console.error("[ingestion] import run progress lookup threw:", error);

    return null;
  }
}

/**
 * Returns a run this chunk just finished (via finishImportRun, terminal
 * `succeeded`) to the resumable `queued` state instead, carrying its
 * updated cursor/total forward in `metadata` — so the NEXT scheduler tick's
 * existing claimQueuedImportRun() (the exact same claim already used for a
 * fresh manual request) picks it up and continues, rather than treating it
 * as done. Between chunks the row is never `running` — no Worker owns it —
 * which is what actually fixes the stuck-run incident this feature exists
 * for.
 *
 * Guarded on `.eq("status","succeeded")`: this must only ever act on the
 * exact row `finishImportRun` just wrote moments earlier in the SAME
 * request. Returns `false` (not an error) if that guard doesn't match —
 * the same "zero rows matched, safely no-op" pattern every other
 * conditional import_runs write in this file already uses.
 */
export async function markImportRunResumable(runId: string, progress: WebsiteCollectionProgress): Promise<boolean> {
  try {
    const { data, error } = await supabaseAdmin
      .from("import_runs")
      .update({
        status: "queued" satisfies ImportRunStatus,
        completed_at: null,
        metadata: { [METADATA_CURSOR_KEY]: progress.cursor, [METADATA_TOTAL_KEY]: progress.total },
      })
      .eq("id", runId)
      .eq("status", "succeeded" satisfies ImportRunStatus)
      .select("id");

    if (error) {
      console.error("[ingestion] marking import run resumable failed:", error.message);

      return false;
    }

    return (data ?? []).length > 0;
  } catch (error) {
    console.error("[ingestion] marking import run resumable threw:", error);

    return false;
  }
}

/**
 * Best-effort, non-status-changing refresh of the final cursor/total on the
 * LAST chunk of a website collection — called only after `finishImportRun`
 * has already terminally written `succeeded` for this same run, purely so
 * the admin "Processed X / Y" display (task item 13) reflects the true
 * final count rather than the previous chunk's stale numbers. Never
 * throws, never affects the run's actual success/failure — a failure here
 * only means the LAST-shown progress number is slightly stale, nothing
 * more.
 */
export async function recordFinalWebsiteCollectionProgress(runId: string, progress: WebsiteCollectionProgress): Promise<void> {
  try {
    const { error } = await supabaseAdmin
      .from("import_runs")
      .update({ metadata: { [METADATA_CURSOR_KEY]: progress.cursor, [METADATA_TOTAL_KEY]: progress.total } })
      .eq("id", runId);

    if (error) {
      console.error("[ingestion] recording final website collection progress failed:", error.message);
    }
  } catch (error) {
    console.error("[ingestion] recording final website collection progress threw:", error);
  }
}

/**
 * Terminal-state write, CONDITIONAL on the row still being `running` —
 * this is what closes the race the task describes: an admin's Recover
 * Stuck Run moving a row to `cancelled` must never be silently overwritten
 * by a crashed-but-still-executing worker finishing later and calling this
 * with `succeeded`.
 *
 * Returns `false` (not an error) when zero rows matched — meaning another
 * trusted operation already moved this run to a different status first.
 * The caller (src/ingestion/ingest.ts) must not treat that as its own
 * success and must not retry blindly; it should simply stop.
 */
export async function finishImportRun(
  runId: string,
  status: ImportRunStatus,
  counters: ImportRunCounters
): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from("import_runs")
    .update({
      status,
      // `import_runs_completed_after_started` requires this to be >= started_at.
      completed_at: new Date().toISOString(),
      items_received: counters.itemsReceived,
      items_processed: counters.itemsProcessed,
      items_created: counters.itemsCreated,
      items_updated: counters.itemsUpdated,
      items_rejected: counters.itemsRejected,
      error_count: counters.errorCount,
    })
    .eq("id", runId)
    .eq("status", "running" satisfies ImportRunStatus)
    .select("id");

  if (error) {
    fail("import run completion failed", error);
  }

  return (data ?? []).length > 0;
}

export type RunControlCheck =
  /** The row is still `running`; `cancellationRequested` reflects real, freshly-read DB state. */
  | { outcome: "ok"; cancellationRequested: boolean }
  /** The row is no longer `running` at all — a trusted recovery operation already moved it to a terminal status between heartbeats. */
  | { outcome: "superseded" }
  /** The check itself failed (network/DB error) — NOT the same as "superseded". Caller decides how to treat repeated failures. */
  | { outcome: "check_failed" };

/**
 * One combined round-trip for the ingestion loop's periodic control check
 * (src/ingestion/ingest.ts, throttled by src/ingestion/heartbeat.ts):
 * writes a fresh heartbeat AND reads back the current cancellation request,
 * conditioned on the row still being `running`.
 *
 * `outcome: "superseded"` means the row is no longer `running` at all — a
 * trusted recovery operation already moved it to a terminal status between
 * heartbeats. The worker must stop immediately and must NOT attempt its own
 * terminal write (finishImportRun's own `.eq("status","running")` guard
 * would safely no-op that write anyway, but the caller can skip it
 * entirely and log the more specific reason).
 *
 * `outcome: "check_failed"` is deliberately NOT treated as a run-ending
 * error here — a transient read/write error must not destroy an otherwise
 * healthy import over one missed heartbeat. It is returned as its own
 * distinct outcome (rather than silently defaulting to "ok") specifically
 * so the caller can count consecutive failures and log a louder warning if
 * they keep happening — see MAX_CONSECUTIVE_CONTROL_FAILURES in ingest.ts.
 * A persistent control-plane outage would make cancellation impossible and
 * must never be silently invisible in server logs, even though it does not
 * abort the run.
 */
export async function recordHeartbeatAndCheckCancellation(runId: string): Promise<RunControlCheck> {
  try {
    const { data, error } = await supabaseAdmin
      .from("import_runs")
      .update({ heartbeat_at: new Date().toISOString() })
      .eq("id", runId)
      .eq("status", "running" satisfies ImportRunStatus)
      .select("cancellation_requested_at")
      .maybeSingle();

    if (error) {
      console.error("[ingestion] heartbeat/cancellation check failed:", error.message);

      return { outcome: "check_failed" };
    }

    if (!data) {
      return { outcome: "superseded" };
    }

    const row = data as { cancellation_requested_at: string | null };

    return { outcome: "ok", cancellationRequested: row.cancellation_requested_at !== null };
  } catch (error) {
    console.error("[ingestion] heartbeat/cancellation check threw:", error);

    return { outcome: "check_failed" };
  }
}

export interface ImportErrorEntry {
  externalReference: string | null;
  errorCode: string;
  message: string;
  /** Small, whitelisted diagnostic snapshot. Never a raw external payload. */
  payload: Record<string, unknown> | null;
}

/**
 * Writes one item-level failure. Deliberately swallows its own errors: losing an
 * error row must not abort a run that is otherwise making progress.
 */
export async function recordImportError(
  runId: string,
  entry: ImportErrorEntry
): Promise<boolean> {
  const { error } = await supabaseAdmin.from("import_errors").insert({
    import_run_id: runId,
    external_reference: entry.externalReference,
    error_code: entry.errorCode,
    message: entry.message,
    payload: entry.payload,
  });

  return !error;
}

/** Stamped only when a run completes without a catastrophic failure. */
export async function markDataSourceSuccess(
  dataSourceId: string
): Promise<void> {
  const now = new Date().toISOString();

  await supabaseAdmin
    .from("data_sources")
    .update({ last_success_at: now, updated_at: now })
    .eq("id", dataSourceId);
}

// -----------------------------------------------------------------------------
// Reference data
// -----------------------------------------------------------------------------

/**
 * Loaded once per run. Both tables are tiny, and this turns per-item slug
 * resolution into a map lookup instead of a query.
 *
 * Marketplaces are not filtered by `is_active`: an inactive marketplace is
 * still a known one, and treating it as unknown would reject items for a reason
 * the adapter cannot see.
 */
export async function loadMarketplaceIds(): Promise<Map<string, string>> {
  const { data, error } = await supabaseAdmin
    .from("marketplaces")
    .select("id, slug");

  if (error) {
    fail("marketplace load failed", error);
  }

  const rows = (data ?? []) as Array<{ id: string; slug: string }>;

  return new Map(rows.map((row) => [row.slug, row.id]));
}

export async function loadCategoryIds(): Promise<Map<string, string>> {
  const { data, error } = await supabaseAdmin
    .from("categories")
    .select("id, slug");

  if (error) {
    fail("category load failed", error);
  }

  const rows = (data ?? []) as Array<{ id: string; slug: string }>;

  return new Map(rows.map((row) => [row.slug, row.id]));
}

// -----------------------------------------------------------------------------
// Merchants
// -----------------------------------------------------------------------------

export interface MerchantInput {
  marketplaceId: string;
  externalMerchantId: string;
  name: string;
  storeUrl?: string;
  isOfficial?: boolean;
}

interface MerchantRow {
  id: string;
  name: string;
  store_url: string | null;
  is_official: boolean;
}

async function selectMerchant(
  marketplaceId: string,
  externalMerchantId: string
): Promise<MerchantRow | null> {
  const { data, error } = await supabaseAdmin
    .from("merchants")
    .select("id, name, store_url, is_official")
    .eq("marketplace_id", marketplaceId)
    .eq("external_merchant_id", externalMerchantId)
    .maybeSingle();

  if (error) {
    fail("merchant lookup failed", error);
  }

  return (data as MerchantRow | null) ?? null;
}

/** Mutable metadata only — identity columns are never patched. */
function merchantPatch(
  existing: MerchantRow,
  input: MerchantInput
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};

  if (existing.name !== input.name) {
    patch.name = input.name;
  }

  if (input.storeUrl !== undefined && existing.store_url !== input.storeUrl) {
    patch.store_url = input.storeUrl;
  }

  if (
    input.isOfficial !== undefined &&
    existing.is_official !== input.isOfficial
  ) {
    patch.is_official = input.isOfficial;
  }

  return patch;
}

/**
 * Resolves a merchant by its stable identity
 * (`marketplace_id` + `external_merchant_id`), creating it only when absent.
 *
 * The database has a unique constraint on that pair, so a concurrent run that
 * wins the insert produces a unique violation here, which is recovered by
 * re-reading the winner rather than duplicating the merchant.
 */
export async function resolveMerchantId(input: MerchantInput): Promise<string> {
  const existing = await selectMerchant(
    input.marketplaceId,
    input.externalMerchantId
  );

  if (existing) {
    const patch = merchantPatch(existing, input);

    if (Object.keys(patch).length > 0) {
      const { error } = await supabaseAdmin
        .from("merchants")
        .update(patch)
        .eq("id", existing.id);

      if (error) {
        fail("merchant update failed", error);
      }
    }

    return existing.id;
  }

  const { data, error } = await supabaseAdmin
    .from("merchants")
    .insert({
      marketplace_id: input.marketplaceId,
      external_merchant_id: input.externalMerchantId,
      name: input.name,
      slug: slugify(input.name) || null,
      store_url: input.storeUrl ?? null,
      is_official: input.isOfficial ?? false,
    })
    .select("id")
    .single();

  if (!error && data) {
    return (data as { id: string }).id;
  }

  if (isUniqueViolation(error)) {
    const winner = await selectMerchant(
      input.marketplaceId,
      input.externalMerchantId
    );

    if (winner) {
      return winner.id;
    }
  }

  fail("merchant insert failed", error ?? "no row returned");
}

// -----------------------------------------------------------------------------
// Products and listings
// -----------------------------------------------------------------------------

interface ListingRow {
  id: string;
  product_id: string;
  current_price: number | string;
  affiliate_url: string | null;
}

async function selectListing(
  marketplaceId: string,
  externalProductId: string,
  externalVariantId: string
): Promise<ListingRow | null> {
  const { data, error } = await supabaseAdmin
    .from("listings")
    .select("id, product_id, current_price, affiliate_url")
    .eq("marketplace_id", marketplaceId)
    .eq("external_product_id", externalProductId)
    .eq("external_variant_id", externalVariantId)
    .maybeSingle();

  if (error) {
    fail("listing lookup failed", error);
  }

  return (data as ListingRow | null) ?? null;
}

/**
 * Finds the product already used by any variant of the same external product on
 * the same marketplace, so a new variant joins the existing product rather than
 * creating a second one.
 *
 * This is same-marketplace reuse only. Cross-marketplace product matching is a
 * later phase and is deliberately not attempted here.
 */
async function findSiblingProductId(
  marketplaceId: string,
  externalProductId: string
): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from("listings")
    .select("product_id")
    .eq("marketplace_id", marketplaceId)
    .eq("external_product_id", externalProductId)
    .limit(1);

  if (error) {
    fail("sibling listing lookup failed", error);
  }

  const rows = (data ?? []) as Array<{ product_id: string }>;

  return rows.length > 0 ? rows[0].product_id : null;
}

/** A colliding random slug suffix is astronomically unlikely, not impossible — this is the small bounded retry that absorbs it. */
const MAX_PRODUCT_SLUG_ATTEMPTS = 3;

/**
 * Inserts a brand-new canonical product with a freshly generated, permanent
 * slug (see src/lib/slug.ts). Only ever called once per product — refreshing
 * an existing listing/product never runs this and never rewrites its slug,
 * even when the listing's title changes.
 */
async function createProduct(
  listing: ValidatedListing,
  categoryId: string | null
): Promise<string> {
  for (let attempt = 1; attempt <= MAX_PRODUCT_SLUG_ATTEMPTS; attempt += 1) {
    const { data, error } = await supabaseAdmin
      .from("products")
      .insert({
        category_id: categoryId,
        name: listing.title,
        slug: createProductSlug(listing.title),
        brand: listing.brand ?? null,
        description: listing.description ?? null,
        image_url: listing.imageUrl ?? null,
      })
      .select("id")
      .single();

    if (!error && data) {
      return (data as { id: string }).id;
    }

    // Retry with a freshly generated slug only when the failure is actually
    // a slug collision; any other error (including an unrelated unique
    // violation) fails the item immediately rather than retrying blindly.
    if (isUniqueViolation(error) && attempt < MAX_PRODUCT_SLUG_ATTEMPTS) {
      continue;
    }

    fail("product insert failed", error ?? "no row returned");
  }

  fail("product insert failed", "exhausted slug retry attempts");
}

/**
 * Universal Canonical Product Identity (task Part C) — reached only after
 * `findSiblingProductId` finds no same-marketplace sibling (this is the
 * "different marketplace/source, possibly the same real-world product"
 * case §findSiblingProductId's own doc calls out as unimplemented). Every
 * production ingestion path bottoms out at `persistListing`, so wiring the
 * resolver HERE is sufficient to cover every path — see
 * no-source-specific-identity.test.ts for the structural proof that no
 * caller bypasses this.
 *
 * EXACT_MATCH/HIGH_CONFIDENCE_MATCH -> attach to the existing product.
 * AMBIGUOUS/CONFLICT/NO_MATCH -> create a new product (prefer a false
 * negative — a temporary duplicate product — over a false-positive merge,
 * task section 6).
 */
async function resolveOrCreateProduct(listing: ValidatedListing, context: PersistListingContext): Promise<string> {
  const normalized = normalizeProductIdentity(listing.title, listing.brand ?? null);
  const candidates = await findCanonicalProductCandidates(normalized);
  const resolution = await resolveCanonicalProductIdentity({
    title: listing.title,
    brand: listing.brand ?? null,
    candidates,
  });

  logProductIdentityResolution(context.marketplaceId, resolution);

  if ((resolution.result === "EXACT_MATCH" || resolution.result === "HIGH_CONFIDENCE_MATCH") && resolution.matchedProductId) {
    return resolution.matchedProductId;
  }

  return createProduct(listing, context.categoryId);
}

/**
 * Optional ENRICHMENT columns: facts about a listing that only some sources
 * (or some observations) carry — an affiliate link captured through the
 * manual/extension flow, an image, rating, review count, stock status.
 *
 * On an UPDATE of an existing listing, an incoming observation that does not
 * carry one of these (null/undefined) must NOT erase what is already stored:
 * a thinner observation (e.g. an Apify search row) knows less than the row it
 * is refreshing, which says nothing about the value being gone. A PRESENT
 * incoming value still replaces the stored one. On INSERT there is nothing
 * to preserve, so an absent value is simply stored as null.
 *
 * Deliberately NOT in this list:
 *   - current_price: the observation itself — always written (and compared by
 *     persistListing to decide price_history).
 *   - original_price: describes the SAME observation as current_price (the
 *     "was" price it is currently discounted from). Preserving an old value
 *     when the new observation has none would keep showing a stale
 *     strikethrough price after a sale ends, so an absent original_price
 *     intentionally still clears it (existing behaviour, unchanged).
 *   - title / product_url / currency / merchant_id: required identity-ish
 *     fields, always present after validation.
 */
const PRESERVED_WHEN_ABSENT_COLUMNS = ["affiliate_url", "image_url", "stock_status", "rating", "review_count"] as const;

/** Listing columns the engine is allowed to overwrite on every import. */
function mutableListingFields(
  listing: ValidatedListing,
  merchantId: string,
  seenAt: string
): Record<string, unknown> {
  return {
    merchant_id: merchantId,
    title: listing.title,
    current_price: listing.currentPrice,
    original_price: listing.originalPrice ?? null,
    currency: listing.currency,
    product_url: listing.productUrl,
    affiliate_url: listing.affiliateUrl ?? null,
    image_url: listing.imageUrl ?? null,
    stock_status: listing.stockStatus ?? null,
    rating: listing.rating ?? null,
    review_count: listing.reviewCount ?? null,
    // Seeing a listing again re-activates it.
    is_active: true,
    last_seen_at: seenAt,
    updated_at: seenAt,
  };
}

/**
 * The UPDATE payload for an existing listing: the same fields as an insert,
 * minus every enrichment column the incoming observation does not carry — an
 * omitted key in a Supabase update leaves the stored value untouched.
 */
export function mutableListingUpdateFields(
  listing: ValidatedListing,
  merchantId: string,
  seenAt: string,
  existingAffiliateUrl?: string | null
): Record<string, unknown> {
  const fields = mutableListingFields(listing, merchantId, seenAt);

  for (const column of PRESERVED_WHEN_ABSENT_COLUMNS) {
    if (fields[column] === null || fields[column] === undefined) {
      delete fields[column];
    }
  }

  // "Ensure affiliate URL if absent": a generated default fills a null/blank
  // stored value only. An explicit incoming affiliateUrl was already kept
  // above, and any existing non-blank link (manual / extension) is never
  // touched.
  if (fields.affiliate_url === undefined && listing.defaultAffiliateUrl && !existingAffiliateUrl?.trim()) {
    fields.affiliate_url = listing.defaultAffiliateUrl;
  }

  return fields;
}

export interface PersistListingContext {
  marketplaceId: string;
  merchantId: string;
  categoryId: string | null;
}

export interface PersistListingResult {
  listingId: string;
  created: boolean;
  /** True for a new listing, or when an existing listing's price moved. */
  priceChanged: boolean;
}

/**
 * Upserts one listing against its stable identity
 * (`marketplace_id` + `external_product_id` + `external_variant_id`).
 *
 * `product_id`, `first_seen_at` and `created_at` are never rewritten for an
 * existing listing.
 */
export async function persistListing(
  listing: ValidatedListing,
  context: PersistListingContext
): Promise<PersistListingResult> {
  const seenAt = new Date().toISOString();

  const existing = await selectListing(
    context.marketplaceId,
    listing.externalProductId,
    listing.externalVariantId
  );

  if (existing) {
    return updateExistingListing(existing, listing, context, seenAt);
  }

  const productId =
    (await findSiblingProductId(context.marketplaceId, listing.externalProductId)) ??
    (await resolveOrCreateProduct(listing, context));

  const { data, error } = await supabaseAdmin
    .from("listings")
    .insert({
      product_id: productId,
      marketplace_id: context.marketplaceId,
      external_product_id: listing.externalProductId,
      external_variant_id: listing.externalVariantId,
      first_seen_at: seenAt,
      ...mutableListingFields(listing, context.merchantId, seenAt),
      // A brand-new listing with no affiliate link of its own gets the generated default, if any.
      affiliate_url: listing.affiliateUrl ?? listing.defaultAffiliateUrl ?? null,
    })
    .select("id")
    .single();

  if (!error && data) {
    return {
      listingId: (data as { id: string }).id,
      created: true,
      priceChanged: true,
    };
  }

  // A concurrent run inserted the same listing first. Fall back to updating the
  // winner so the retry stays idempotent.
  if (isUniqueViolation(error)) {
    const winner = await selectListing(
      context.marketplaceId,
      listing.externalProductId,
      listing.externalVariantId
    );

    if (winner) {
      return updateExistingListing(winner, listing, context, seenAt);
    }
  }

  fail("listing insert failed", error ?? "no row returned");
}

async function updateExistingListing(
  existing: ListingRow,
  listing: ValidatedListing,
  context: PersistListingContext,
  seenAt: string
): Promise<PersistListingResult> {
  const { error } = await supabaseAdmin
    .from("listings")
    .update(mutableListingUpdateFields(listing, context.merchantId, seenAt, existing.affiliate_url))
    .eq("id", existing.id);

  if (error) {
    fail("listing update failed", error);
  }

  return {
    listingId: existing.id,
    created: false,
    priceChanged: Number(existing.current_price) !== listing.currentPrice,
  };
}

// -----------------------------------------------------------------------------
// Price history
// -----------------------------------------------------------------------------

/** Appends one observation. Only called when shouldRecordPriceHistorySnapshot() (below) says to. */
export async function insertPriceHistory(
  listingId: string,
  price: number,
  originalPrice?: number
): Promise<void> {
  const { error } = await supabaseAdmin.from("price_history").insert({
    listing_id: listingId,
    price,
    original_price: originalPrice ?? null,
  });

  if (error) {
    fail("price history insert failed", error);
  }
}

/**
 * Weekly-snapshot price-history recording policy (cleanup task section 5:
 * "repetitive unchanged observations do not create noisy history points").
 * This is the ONE shared decision every `insertPriceHistory` call site
 * consults — never a second, independently-maintained copy of this rule.
 *
 * A genuine price change (or a brand-new listing, which `persistListing`
 * above already reports as `priceChanged: true`) is ALWAYS recorded
 * immediately — this function never suppresses that. When the price is
 * UNCHANGED, at most one "still watching, still this price" routine
 * snapshot is allowed per rolling 7-day window per listing, so the price
 * chart shows continuity (never gains an unrelated multi-week silent gap
 * that could read as "no longer tracked") without accumulating daily/
 * hourly noise for a price that never moved.
 *
 * Deliberately does NOT touch — and is never called by — any freshness/
 * recheck CADENCE decision (Shopee's recheck due-window, the website
 * watcher's scan/periodic-recheck selection, or the market-benchmark
 * refresh-due aging in src/shopee/recheck.ts): those all decide WHETHER to
 * re-fetch/re-evaluate a listing at all, entirely upstream of and
 * unaffected by this function, which only ever decides whether ONE
 * already-fetched observation gets an additional price_history ROW.
 *
 * Reuses the existing `price_history_listing_observed_idx (listing_id,
 * observed_at desc)` index (0001_core_schema.sql / 0003_ingestion_hardening.sql)
 * — no migration needed. Fails CLOSED (does not record) on a lookup error:
 * this is a routine, low-priority continuity snapshot, never worth risking
 * a duplicate/inconsistent write over, and the next genuine price change
 * (or the next weekly window) recovers on its own.
 */
const WEEKLY_SNAPSHOT_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

export async function shouldRecordPriceHistorySnapshot(
  listingId: string,
  priceChanged: boolean,
  now: Date = new Date()
): Promise<boolean> {
  if (priceChanged) {
    return true;
  }

  const { data, error } = await supabaseAdmin
    .from("price_history")
    .select("observed_at")
    .eq("listing_id", listingId)
    .order("observed_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    console.error("[ingestion-repository] price-history snapshot lookup failed:", error.message);

    return false;
  }

  // No prior observation at all for this listing — should not normally
  // happen here (a listing with zero history would have priceChanged=true
  // from its own opening observation), but recording is the safe default
  // over silently never establishing a first history point.
  if (!data) {
    return true;
  }

  const lastObservedAt = (data as { observed_at: string }).observed_at;
  const elapsedMs = now.getTime() - new Date(lastObservedAt).getTime();

  return elapsedMs >= WEEKLY_SNAPSHOT_INTERVAL_MS;
}
