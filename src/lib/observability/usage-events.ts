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

/**
 * Deliberately silent on failure (no console.error) — until 0028 is
 * applied, EVERY call here fails with "relation does not exist," which is
 * an expected, temporary, already-explained condition, not a genuine
 * anomaly worth log noise on every single DeepSeek/Tavily call in
 * production. Once the migration is applied, this starts capturing real
 * data with no code change needed.
 */
export async function recordServiceUsageEvent(input: RecordServiceUsageEventInput): Promise<void> {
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

    await supabaseAdmin.from("service_usage_events").insert({
      service: input.service,
      operation: input.operation,
      status: input.status,
      input_units: input.inputUnits ?? null,
      output_units: input.outputUnits ?? null,
      latency_ms: input.latencyMs ?? null,
      metadata: input.metadata ?? {},
    });
  } catch {
    // See this module's own doc — never fail the caller, never log noise
    // for the expected "table not applied yet" case.
  }
}

/** Postgres "undefined_table" — the exact, distinguishable signal that 0028 has not been applied yet, vs. a genuine query error. */
const UNDEFINED_TABLE_CODE = "42P01";

function isUndefinedTableError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === UNDEFINED_TABLE_CODE;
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
