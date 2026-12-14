/**
 * Durable external-service usage ledger — writer + reader for
 * `service_usage_events` (supabase/migrations/0028_service_usage_events.sql,
 * NOT YET APPLIED — see that file's own doc for why). Until the migration
 * is applied, `recordServiceUsageEvent` is a harmless best-effort no-op
 * (the insert fails against a table that doesn't exist yet and is silently
 * swallowed, the same "never fail the caller because of logging" contract
 * `src/operations/monitoring/record-event.ts` already established for
 * `operational_events`) and every reader below returns `{status:
 * "unavailable"}` rather than fabricating a zero.
 *
 * PRODUCTION INCIDENT FIX: the writer also short-circuits after its first
 * confirmed "table does not exist" response for the rest of the isolate's
 * lifetime — see `recordServiceUsageEvent`'s own doc for why a naive
 * "always attempt the insert" version of this cost a real, unconditional
 * Supabase round-trip on every single call (a Postgrest error is a normal
 * returned `{error}`, not a thrown exception) and was found, during a live
 * incident investigation, to be inflating the every-minute scheduled cron's
 * CPU/subrequest usage enough to contend with concurrent public requests.
 *
 * BATCHING (task Part G): `recordServiceUsageEvent` (below) still writes
 * ONE row per call — fine for low-volume DeepSeek/Tavily. `retailer_fetch`
 * volume is different (one event per HTTP attempt, dozens per watcher
 * pass), so it goes through `recordRetailerFetchUsage` instead: a
 * synchronous, zero-I/O in-memory accumulator keyed by (operation, status),
 * flushed as a handful of aggregated rows (`event_count` per row) once a
 * small threshold is crossed, rather than one insert per fetch. See that
 * function's own doc for the exact threshold/bound/failure behavior.
 */

import "server-only";

export const USAGE_SERVICES = ["deepseek", "tavily", "retailer_fetch", "apify"] as const;
export type UsageService = (typeof USAGE_SERVICES)[number];

export interface RecordServiceUsageEventInput {
  service: UsageService;
  operation: string;
  status: string;
  inputUnits?: number | null;
  outputUnits?: number | null;
  latencyMs?: number | null;
  /** Safe, non-sensitive context only — never a raw prompt/HTML/API key (see the migration's own column comment). */
  metadata?: Record<string, string | number | boolean | null>;
}

/** Postgres "undefined_table" — the exact, distinguishable signal that 0028 has not been applied yet, vs. a genuine query error. */
const UNDEFINED_TABLE_CODE = "42P01";

function isUndefinedTableError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === UNDEFINED_TABLE_CODE;
}

/**
 * PRODUCTION INCIDENT FINDING — read before touching this flag.
 *
 * Every `.insert()` call below is a REAL Supabase REST round-trip, whether
 * or not the table exists — a Postgrest "relation does not exist" response
 * is a normal `{error}` result, not a thrown exception, so the original
 * version of this function (which never even read that `error`) paid the
 * full network-request cost on EVERY call and had no way to notice the
 * table was missing. `safeFetchText`'s watcher/discovery/scheduler callers
 * can invoke this dozens of times within a single cron tick (once per
 * retailer fetch) — with 0028 unapplied, that is dozens of wasted,
 * unconditional Supabase round-trips PER TICK, every single minute
 * (wrangler.jsonc's `"* * * * *"` trigger). Live `wrangler tail` evidence
 * during the incident investigation showed the scheduled handler
 * "Exceeded CPU Limit" on consecutive ticks, and a same-minute public
 * homepage request took >100s (Cloudflare's own 524 timeout) before the
 * Worker eventually finished it successfully in the background — strongly
 * consistent with the cron tick's own (now inflated) per-fetch overhead
 * contending for the isolate's CPU/subrequest budget against concurrent
 * public HTTP requests.
 *
 * Fix: an in-memory circuit breaker, scoped to this isolate's lifetime —
 * after the FIRST confirmed "table does not exist" response, every later
 * call in the same isolate skips the network call entirely (an immediate,
 * synchronous no-op) instead of repeating a call already known to fail.
 * Resets naturally the moment 0028 is applied and this isolate recycles
 * (new isolates always try once, so real data starts flowing immediately
 * once the table exists — no code change needed then either).
 */
let usageEventsTableConfirmedMissing = false;

/**
 * Deliberately silent on failure (no console.error) — until 0028 is
 * applied, the first call here fails with "relation does not exist," which
 * is an expected, temporary, already-explained condition, not a genuine
 * anomaly worth log noise on every single DeepSeek/Tavily/retailer-fetch
 * call in production. Once the migration is applied, this starts capturing
 * real data with no code change needed.
 */
export async function recordServiceUsageEvent(input: RecordServiceUsageEventInput): Promise<void> {
  if (usageEventsTableConfirmedMissing) {
    return;
  }

  try {
    // A dynamic import, not a static one: `@/lib/supabase-admin` throws at
    // MODULE-EVALUATION time (not call time) when its required env vars
    // are absent — a static import here would make every caller of this
    // function (callDeepSeekChatJSON, chiefly) fail to even load in any
    // test/environment that doesn't configure Supabase, which is exactly
    // the "never fail the caller because of logging" contract this module
    // exists to uphold. A dynamic import's rejection happens INSIDE this
    // try block, where it's safely swallowed like every other failure here.
    const { supabaseAdmin } = await import("@/lib/supabase-admin");

    const { error } = await supabaseAdmin.from("service_usage_events").insert({
      service: input.service,
      operation: input.operation,
      status: input.status,
      input_units: input.inputUnits ?? null,
      output_units: input.outputUnits ?? null,
      latency_ms: input.latencyMs ?? null,
      metadata: input.metadata ?? {},
      // One row = one call for DeepSeek/Tavily (task section 9: "per-call
      // rows are acceptable... event_count defaulting to 1"). Explicit
      // rather than relying on the column's own DB default, so every row
      // this codebase writes is self-describing without needing to know
      // which writer produced it.
      event_count: 1,
    });

    if (error && isUndefinedTableError(error)) {
      usageEventsTableConfirmedMissing = true;
    }
  } catch {
    // See this module's own doc — never fail the caller, never log noise
    // for the expected "table not applied yet" case.
  }
}

// -----------------------------------------------------------------------------
// Retailer-fetch batching (task Part G)
// -----------------------------------------------------------------------------

export type RetailerFetchStatus = "success" | "failure";

interface RetailerFetchBucket {
  count: number;
  totalLatencyMs: number;
  minLatencyMs: number;
  maxLatencyMs: number;
}

/** Keyed by `${operation}|${status}` — a small, fixed cartesian product (5 operations x 2 statuses = 10 possible buckets at most), never unbounded key growth. */
const retailerFetchBuckets = new Map<string, RetailerFetchBucket>();
let totalAccumulatedRetailerFetchEvents = 0;

/** Auto-flush once this many TOTAL accumulated events (across all buckets) are pending — task section 3's "20-50" range, picked at the conservative end so a batch write happens well before any bucket could itself grow large. */
const FLUSH_THRESHOLD_EVENTS = 30;

/**
 * Hard per-bucket cap — bounds memory even if Supabase is unreachable for
 * an extended period and flushes keep failing (task section 7: "must not
 * grow forever... never allow observability to become a reliability
 * risk"). Once a bucket hits this, further same-key events are silently
 * dropped (not counted) rather than growing the bucket further — a
 * bounded undercount during a genuine, sustained outage is the honest,
 * safe trade-off, never a memory leak.
 */
const MAX_EVENTS_PER_BUCKET = 5_000;

function retailerFetchBucketKey(operation: string, status: RetailerFetchStatus): string {
  return `${operation}|${status}`;
}

/**
 * Records ONE retailer-fetch attempt into the in-memory accumulator —
 * purely synchronous, zero I/O, effectively free (a Map lookup + a few
 * number additions). This is what `safeFetchText` calls for EVERY fetch
 * (task section 2: "must NOT await or trigger one database insert for
 * every fetch") — it never itself awaits anything.
 *
 * Auto-flushes (fire-and-await, not fire-and-forget — see
 * flushRetailerFetchUsage's own doc for why this returns a promise the
 * caller CAN await) once FLUSH_THRESHOLD_EVENTS total events have
 * accumulated. That means roughly 1 in every `FLUSH_THRESHOLD_EVENTS`
 * calls actually does I/O — the other ~97% return an already-resolved
 * promise instantly.
 */
export function recordRetailerFetchUsage(operation: string, status: RetailerFetchStatus, latencyMs: number): Promise<void> {
  const key = retailerFetchBucketKey(operation, status);
  const bucket = retailerFetchBuckets.get(key);

  if (!bucket) {
    retailerFetchBuckets.set(key, { count: 1, totalLatencyMs: latencyMs, minLatencyMs: latencyMs, maxLatencyMs: latencyMs });
    totalAccumulatedRetailerFetchEvents += 1;
  } else if (bucket.count < MAX_EVENTS_PER_BUCKET) {
    bucket.count += 1;
    bucket.totalLatencyMs += latencyMs;
    bucket.minLatencyMs = Math.min(bucket.minLatencyMs, latencyMs);
    bucket.maxLatencyMs = Math.max(bucket.maxLatencyMs, latencyMs);
    totalAccumulatedRetailerFetchEvents += 1;
  }
  // else: bucket at its hard cap — this event is dropped (never counted),
  // the documented, bounded trade-off above.

  if (totalAccumulatedRetailerFetchEvents >= FLUSH_THRESHOLD_EVENTS) {
    return flushRetailerFetchUsage();
  }

  return Promise.resolve();
}

/**
 * Flushes every accumulated bucket as ONE bulk insert (one Supabase
 * round-trip for however many distinct (operation, status) buckets exist
 * — at most 10, see retailerFetchBuckets's own doc — never one insert per
 * bucket, and never one per underlying fetch event).
 *
 * Snapshots and clears the accumulator SYNCHRONOUSLY before the first
 * `await` — later calls to recordRetailerFetchUsage during this flush's
 * own network round-trip start a fresh accumulation cleanly, never lost or
 * double-counted.
 *
 * Failure handling (task section 6/7 — "no retry loop"): on failure, the
 * snapshotted batch is simply dropped after a single safe, count-only log
 * line — never retried, never re-queued. Telemetry loss during a genuine
 * outage is the accepted, documented trade-off; it must never come back to
 * threaten reliability by holding growing state or retrying.
 */
export async function flushRetailerFetchUsage(): Promise<void> {
  if (retailerFetchBuckets.size === 0) {
    return;
  }

  const snapshot = Array.from(retailerFetchBuckets.entries());

  retailerFetchBuckets.clear();
  totalAccumulatedRetailerFetchEvents = 0;

  if (usageEventsTableConfirmedMissing) {
    // See the circuit breaker's own doc — cheap, no-op until 0028 is
    // applied and a fresh isolate tries again. Dropping the snapshot here
    // (rather than re-accumulating it) keeps this path a true no-op, with
    // the same "extremely cheap before 0028 exists" guarantee as before.
    return;
  }

  const rows = snapshot.map(([key, bucket]) => {
    const [operation, status] = key.split("|") as [string, RetailerFetchStatus];

    return {
      service: "retailer_fetch" as const,
      operation,
      status,
      input_units: null,
      output_units: null,
      latency_ms: Math.round(bucket.totalLatencyMs / bucket.count),
      metadata: { minLatencyMs: bucket.minLatencyMs, maxLatencyMs: bucket.maxLatencyMs },
      event_count: bucket.count,
    };
  });

  try {
    const { supabaseAdmin } = await import("@/lib/supabase-admin");
    const { error } = await supabaseAdmin.from("service_usage_events").insert(rows);

    if (error) {
      if (isUndefinedTableError(error)) {
        usageEventsTableConfirmedMissing = true;
      } else {
        // Safe, count-only diagnostic — never the batch content itself.
        console.error(`[usage-events] retailer_fetch batch flush failed (${rows.length} rows dropped):`, error.message);
      }
    }
  } catch (error) {
    console.error(`[usage-events] retailer_fetch batch flush threw (${rows.length} rows dropped):`, error);
  }
}

/** Test-only reset so accumulator/breaker state never leaks between test files. */
export function __resetUsageEventsCircuitBreakerForTests(): void {
  usageEventsTableConfirmedMissing = false;
  retailerFetchBuckets.clear();
  totalAccumulatedRetailerFetchEvents = 0;
}

// -----------------------------------------------------------------------------
// Reserve -> finalize pattern (used by Apify, whose monthly budget guard must
// be able to PROVE a paid call is on the ledger before the call is made).
// -----------------------------------------------------------------------------

/**
 * Inserts one usage row and returns its id, or null when the row could not be
 * durably written (table missing, insert error, or insert threw). Unlike
 * recordServiceUsageEvent this is NOT best-effort-and-forget: a caller that
 * needs the guarantee (the Apify budget guard) treats null as "do not spend".
 */
export async function reserveServiceUsageEvent(input: RecordServiceUsageEventInput): Promise<number | null> {
  if (usageEventsTableConfirmedMissing) {
    return null;
  }

  try {
    const { supabaseAdmin } = await import("@/lib/supabase-admin");

    const { data, error } = await supabaseAdmin
      .from("service_usage_events")
      .insert({
        service: input.service,
        operation: input.operation,
        status: input.status,
        input_units: input.inputUnits ?? null,
        output_units: input.outputUnits ?? null,
        latency_ms: input.latencyMs ?? null,
        metadata: input.metadata ?? {},
        event_count: 1,
      })
      .select("id")
      .single();

    if (error) {
      if (isUndefinedTableError(error)) {
        usageEventsTableConfirmedMissing = true;
      }

      return null;
    }

    const id = (data as { id: number } | null)?.id;

    return typeof id === "number" ? id : null;
  } catch {
    return null;
  }
}

export interface FinalizeServiceUsageEventPatch {
  status: string;
  outputUnits?: number | null;
  latencyMs?: number | null;
  metadata: Record<string, string | number | boolean | null>;
}

/** Updates a row created by reserveServiceUsageEvent with the call's outcome. Returns whether the update was applied; never throws. */
export async function finalizeServiceUsageEvent(id: number, patch: FinalizeServiceUsageEventPatch): Promise<boolean> {
  try {
    const { supabaseAdmin } = await import("@/lib/supabase-admin");

    const { error } = await supabaseAdmin
      .from("service_usage_events")
      .update({
        status: patch.status,
        output_units: patch.outputUnits ?? null,
        latency_ms: patch.latencyMs ?? null,
        metadata: patch.metadata,
      })
      .eq("id", id);

    return !error;
  } catch {
    return false;
  }
}

export type UsageAvailability<T> = { status: "ok"; value: T } | { status: "unavailable" } | { status: "error" };

interface UsageEventRow {
  service: UsageService;
  operation: string;
  status: string;
  input_units: number | null;
  output_units: number | null;
  occurred_at: string;
  /** How many actual calls/fetch attempts this row represents — always present (DB default 1), never null. Readers MUST sum this, never COUNT(rows) (task section 5). */
  event_count: number;
}

/** Bounded — a day's worth of usage events for cost/breakdown aggregation; generous but not unlimited, same "bounded row set, aggregate in-process" pattern as src/lib/admin/analytics/queries.ts. */
const MAX_USAGE_EVENT_ROWS = 20_000;

export async function loadUsageEventsSince(sinceIso: string): Promise<UsageAvailability<UsageEventRow[]>> {
  try {
    const { supabaseAdmin } = await import("@/lib/supabase-admin");
    const { data, error } = await supabaseAdmin
      .from("service_usage_events")
      .select("service, operation, status, input_units, output_units, occurred_at, event_count")
      .gte("occurred_at", sinceIso)
      .order("occurred_at", { ascending: false })
      .limit(MAX_USAGE_EVENT_ROWS);

    if (error) {
      if (isUndefinedTableError(error)) {
        return { status: "unavailable" };
      }

      console.error("[usage-events] load failed:", error.message);

      return { status: "error" };
    }

    return { status: "ok", value: (data ?? []) as UsageEventRow[] };
  } catch (error) {
    if (isUndefinedTableError(error)) {
      return { status: "unavailable" };
    }

    console.error("[usage-events] load threw:", error);

    return { status: "error" };
  }
}

export type { UsageEventRow };

/** One Apify usage row, as read by the monthly budget guard. `metadata` is the raw jsonb — callers must validate each field. */
export interface ApifyUsageRow {
  status: string;
  event_count: number;
  occurred_at: string;
  metadata: Record<string, unknown> | null;
}

/** Hard ceiling on rows read for the budget: a result this large means the ledger can no longer be summed reliably, so the guard treats it as unavailable (fail closed). */
export const MAX_APIFY_USAGE_ROWS = 5_000;

/** All Apify usage rows since `sinceIso` (one query). Never mixes in other services. */
export async function loadApifyUsageEventsSince(sinceIso: string): Promise<UsageAvailability<ApifyUsageRow[]>> {
  try {
    const { supabaseAdmin } = await import("@/lib/supabase-admin");
    const { data, error } = await supabaseAdmin
      .from("service_usage_events")
      .select("status, event_count, occurred_at, metadata")
      .eq("service", "apify")
      .gte("occurred_at", sinceIso)
      .order("occurred_at", { ascending: false })
      .limit(MAX_APIFY_USAGE_ROWS);

    if (error) {
      return isUndefinedTableError(error) ? { status: "unavailable" } : { status: "error" };
    }

    const rows = (data ?? []) as ApifyUsageRow[];

    return rows.length >= MAX_APIFY_USAGE_ROWS ? { status: "error" } : { status: "ok", value: rows };
  } catch (error) {
    return isUndefinedTableError(error) ? { status: "unavailable" } : { status: "error" };
  }
}
