/**
 * The schema `scripts/check-schema.mjs` verifies, kept as plain data +
 * pure helpers (no Supabase client, no I/O) so it can be unit-tested
 * (src/lib/db/schema-requirements.test.ts) and shared by the CLI.
 *
 * Table EXISTENCE is not enough: a table created by an older form of a
 * migration can lack a later additive column (exactly what happened to
 * service_usage_events.event_count). So each entry below lists the columns
 * the current code actually reads/writes.
 */

export const CORE_TABLES = ["products", "listings", "deals", "marketplaces"];

export const OPTIONAL_TABLES = [{ table: "shopee_listing_refresh_state", label: "shopee_refresh_queue (0029)" }];

/** Optional capabilities whose table must exist AND carry every listed column. */
export const OPTIONAL_TABLE_COLUMNS = [
  {
    table: "service_usage_events",
    label: "service_usage_events (0028/0031)",
    columns: ["id", "service", "operation", "occurred_at", "status", "input_units", "output_units", "latency_ms", "metadata", "event_count"],
  },
  {
    table: "market_price_observations",
    label: "market_price_observations (0033)",
    columns: ["id", "query_key", "product_id", "listing_id", "hostname", "merchant_name", "source_type", "product_title", "price", "url", "identity_confidence", "variant_safety", "evidence_quality", "is_official_rrp", "observed_at", "observed_day", "expires_at"],
  },
  {
    table: "market_intelligence_state",
    label: "market_intelligence_state (0033)",
    columns: ["product_id", "last_attempt_at", "last_success_at", "attempts", "consecutive_failures", "last_result", "observation_count"],
  },
  {
    table: "discovery_targets",
    label: "smart_discovery_targets (0032)",
    columns: ["id", "keyword", "category", "enabled", "priority", "exploration_weight", "source", "created_at", "updated_at"],
  },
  {
    table: "discovery_selections",
    label: "smart_discovery_selections (0032)",
    columns: ["id", "target_id", "keyword", "category", "status", "selection_mode", "reason", "strategy", "deterministic_score", "ranking", "planned_at", "consumed_at", "import_run_id", "outcome"],
  },
];

/** Single optional columns on tables that are otherwise core/always-present. */
export const OPTIONAL_COLUMNS = [{ table: "social_posts", column: "manual_status", label: "social_desk_manual_workflow (0030)" }];

/**
 * Given the per-column probe results for one table ({ column, status } where
 * status is "OK" | "MISSING" | "ERROR"), returns the summary the CLI prints.
 * A table is READY only if EVERY required column probed OK.
 */
export function summarizeColumnProbes(probes) {
  const missing = probes.filter((probe) => probe.status === "MISSING").map((probe) => probe.column);
  const errored = probes.filter((probe) => probe.status === "ERROR" || probe.status === "UNREACHABLE");

  if (missing.length > 0) {
    return { status: "MISSING", missingColumns: missing };
  }

  if (errored.length > 0) {
    return { status: "ERROR", detail: errored.map((probe) => probe.column).join(", ") };
  }

  return { status: "OK", missingColumns: [] };
}
