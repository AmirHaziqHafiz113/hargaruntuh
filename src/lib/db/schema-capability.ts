/**
 * Shared "is this an optional-feature schema gap, or a real outage?"
 * classifier — the SAME distinction `src/lib/observability/usage-events.ts`
 * already hand-rolled for `service_usage_events` (0028, still unapplied at
 * the time this module was written), generalized so every OTHER optional
 * table (starting with `shopee_listing_refresh_state`, 0029) can reuse one
 * proven implementation instead of re-deriving its own Postgres/PostgREST
 * error-code knowledge.
 *
 * Three distinct outcomes, never collapsed into one generic "DB error":
 *   - FEATURE_SCHEMA_MISSING — the specific table/column this call needed
 *     genuinely does not exist yet (an unapplied migration). Expected,
 *     temporary, not a page-crashing anomaly — the caller should degrade
 *     the ONE optional feature, not fail the whole request.
 *   - DATABASE_UNAVAILABLE — Supabase itself could not be reached at all
 *     (network/connection failure) — everything depending on the database
 *     is degraded, not just one optional feature; still never a thrown,
 *     uncaught exception from a caller that uses this classifier.
 *   - UNEXPECTED_DB_ERROR — a real, non-schema database error (permissions,
 *     constraint violation, malformed query, etc.) that a missing-table
 *     story would misleadingly hide. Genuine outages must stay visible —
 *     never silently reclassified as "feature unavailable."
 */

// Postgres native error codes (present on supabase-js's PostgrestError when
// PostgREST forwards the underlying Postgres error code).
const UNDEFINED_TABLE_CODE = "42P01"; // relation "x" does not exist
const UNDEFINED_COLUMN_CODE = "42703"; // column "x" does not exist

// PostgREST's OWN error codes — what hosted Supabase actually returns most
// of the time for a table/column PostgREST's schema cache doesn't know
// about (a schema-cache miss can happen even when the underlying Postgres
// error code isn't forwarded verbatim).
const POSTGREST_TABLE_NOT_IN_SCHEMA_CACHE = "PGRST205";
const POSTGREST_COLUMN_NOT_IN_SCHEMA_CACHE = "PGRST204";

const SCHEMA_MISSING_CODES = new Set([
  UNDEFINED_TABLE_CODE,
  UNDEFINED_COLUMN_CODE,
  POSTGREST_TABLE_NOT_IN_SCHEMA_CACHE,
  POSTGREST_COLUMN_NOT_IN_SCHEMA_CACHE,
]);

// Fallback message-shape check for the rare case a client/proxy strips the
// structured `code` field but keeps a human-readable message — never the
// PRIMARY signal (a `code` match is always preferred and unambiguous), only
// a secondary net.
const SCHEMA_MISSING_MESSAGE_PATTERN = /relation .* does not exist|schema cache|could not find the table|could not find the .* column/i;

export type DbCapabilityStatus = "FEATURE_SCHEMA_MISSING" | "DATABASE_UNAVAILABLE" | "UNEXPECTED_DB_ERROR";

interface PostgrestLikeError {
  code?: unknown;
  message?: unknown;
}

function asErrorLike(error: unknown): PostgrestLikeError | null {
  return typeof error === "object" && error !== null ? (error as PostgrestLikeError) : null;
}

export function isSchemaMissingError(error: unknown): boolean {
  const err = asErrorLike(error);

  if (!err) {
    return false;
  }

  if (typeof err.code === "string" && SCHEMA_MISSING_CODES.has(err.code)) {
    return true;
  }

  return typeof err.message === "string" && SCHEMA_MISSING_MESSAGE_PATTERN.test(err.message);
}

/** A thrown (not merely returned-as-`{error}`) network/connection failure — e.g. `fetch failed`, DNS/TLS errors. Supabase-js throws these rather than resolving with a PostgrestError. */
export function isDatabaseUnavailableError(error: unknown): boolean {
  if (error instanceof TypeError) {
    return true; // the shape `fetch()` itself throws on a network failure
  }

  const err = asErrorLike(error);

  return typeof err?.message === "string" && /fetch failed|network|ECONNREFUSED|ETIMEDOUT|ENOTFOUND/i.test(err.message);
}

export function classifyDbError(error: unknown): DbCapabilityStatus {
  if (isSchemaMissingError(error)) {
    return "FEATURE_SCHEMA_MISSING";
  }

  if (isDatabaseUnavailableError(error)) {
    return "DATABASE_UNAVAILABLE";
  }

  return "UNEXPECTED_DB_ERROR";
}

/**
 * Per-isolate circuit breaker (the same production-incident-derived
 * pattern as usage-events.ts's `usageEventsTableConfirmedMissing`): once a
 * table/feature is CONFIRMED missing, every later check in the same
 * isolate short-circuits to a synchronous "yes, still missing" rather than
 * repeating a Supabase round-trip already known to fail — this is what
 * keeps a missing optional table from turning into a per-tick/per-request
 * DB-call storm (task: "missing service_usage_events does not create
 * per-fetch DB storms," generalized to every optional table). Resets
 * naturally on the next isolate/deploy — a fresh isolate always probes
 * once, so real data starts flowing immediately once a migration is
 * actually applied, with no code change needed.
 */
export function createSchemaCircuitBreaker() {
  let confirmedMissing = false;

  return {
    isConfirmedMissing: (): boolean => confirmedMissing,
    /** Call with any error this feature's queries returned/threw. Returns true iff this observation confirms (or reconfirms) the schema is missing. */
    observe: (error: unknown): boolean => {
      if (isSchemaMissingError(error)) {
        confirmedMissing = true;

        return true;
      }

      return false;
    },
  };
}
