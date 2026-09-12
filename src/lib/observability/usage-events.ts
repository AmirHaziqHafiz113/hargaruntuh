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
 */

import "server-only";

export const USAGE_SERVICES = ["deepseek", "tavily", "retailer_fetch"] as const;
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
    });

    if (error && isUndefinedTableError(error)) {
      usageEventsTableConfirmedMissing = true;
    }
  } catch {
    // See this module's own doc — never fail the caller, never log noise
    // for the expected "table not applied yet" case.
  }
}

/** Test-only reset so the breaker state never leaks between test files. */
export function __resetUsageEventsCircuitBreakerForTests(): void {
  usageEventsTableConfirmedMissing = false;
}

export type UsageAvailability<T> = { status: "ok"; value: T } | { status: "unavailable" } | { status: "error" };

interface UsageEventRow {
  service: UsageService;
  operation: string;
  status: string;
  input_units: number | null;
  output_units: number | null;
  occurred_at: string;
}

/** Bounded — a day's worth of usage events for cost/breakdown aggregation; generous but not unlimited, same "bounded row set, aggregate in-process" pattern as src/lib/admin/analytics/queries.ts. */
const MAX_USAGE_EVENT_ROWS = 20_000;

export async function loadUsageEventsSince(sinceIso: string): Promise<UsageAvailability<UsageEventRow[]>> {
  try {
    const { supabaseAdmin } = await import("@/lib/supabase-admin");
    const { data, error } = await supabaseAdmin
      .from("service_usage_events")
      .select("service, operation, status, input_units, output_units, occurred_at")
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
