#!/usr/bin/env node
/**
 * Read-only database schema/capability check ("CHEAPSKIT PRODUCTION
 * STABILITY HARDENING" Part 13). Never applies a migration, never writes
 * anything — this only reports whether the tables the CURRENT codebase
 * expects actually exist against whichever Supabase project the
 * configured env vars point at.
 *
 * CORE tables — if any of these are missing, the release is blocked
 * (whole-site outage risk, not a degradable feature):
 *   products, listings, deals, marketplaces
 *
 * OPTIONAL CAPABILITIES — a missing table/column here disables/degrades ONE
 * feature, never the whole site (see src/lib/db/schema-capability.ts and
 * every module that already uses it — src/lib/observability/usage-events.ts,
 * src/shopee/refresh-queue.ts, src/lib/admin/social-desk/today-queries.ts):
 *   service_usage_events            (0028) — DeepSeek/Tavily/retailer-fetch usage ledger
 *   shopee_listing_refresh_state    (0029) — Shopee Priority Refresh Scheduler / Auto Refresh worker
 *   social_posts.manual_status      (0030) — Daily Social Deal Desk (the underlying
 *                                    `social_posts` TABLE is already CORE-adjacent —
 *                                    part of the existing automated review/outbox
 *                                    pipeline — so this checks the specific NEW
 *                                    COLUMN 0030 adds, not just table existence)
 *
 * Usage:
 *   node scripts/check-schema.mjs            # human-readable report
 *   node scripts/check-schema.mjs --json      # machine-readable report
 *   node scripts/check-schema.mjs --fail-on-core-missing   # exit 1 if any CORE table is missing (used by verify:release)
 */

import { createClient } from "@supabase/supabase-js";

const CORE_TABLES = ["products", "listings", "deals", "marketplaces"];
const OPTIONAL_TABLES = [
  { table: "service_usage_events", label: "service_usage_events (0028)" },
  { table: "shopee_listing_refresh_state", label: "shopee_refresh_queue (0029)" },
];
const OPTIONAL_COLUMNS = [{ table: "social_posts", column: "manual_status", label: "social_desk_manual_workflow (0030)" }];

// Same codes/pattern as src/lib/db/schema-capability.ts's isSchemaMissingError
// — kept in sync manually since this script runs standalone via plain
// `node`, outside the TypeScript build.
const SCHEMA_MISSING_CODES = new Set(["42P01", "42703", "PGRST205", "PGRST204"]);

function isSchemaMissingError(error) {
  if (!error) return false;
  if (typeof error.code === "string" && SCHEMA_MISSING_CODES.has(error.code)) return true;

  return (
    typeof error.message === "string" &&
    /relation .* does not exist|column .* does not exist|schema cache|could not find the table|could not find the .* column/i.test(error.message)
  );
}

async function checkTable(client, table) {
  try {
    const { error } = await client.from(table).select("*").limit(1);

    if (!error) return { table, status: "OK" };
    if (isSchemaMissingError(error)) return { table, status: "MISSING" };

    return { table, status: "ERROR", detail: error.message };
  } catch (error) {
    return { table, status: "UNREACHABLE", detail: error instanceof Error ? error.message : String(error) };
  }
}

/** Checks one specific COLUMN, not just table existence — a table can exist while a later migration's own additive column has not been applied yet. */
async function checkColumn(client, table, column) {
  try {
    const { error } = await client.from(table).select(column).limit(1);

    if (!error) return { table, status: "OK" };
    if (isSchemaMissingError(error)) return { table, status: "MISSING" };

    return { table, status: "ERROR", detail: error.message };
  } catch (error) {
    return { table, status: "UNREACHABLE", detail: error instanceof Error ? error.message : String(error) };
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const asJson = args.has("--json");
  const failOnCoreMissing = args.has("--fail-on-core-missing");

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;

  if (!url || !key) {
    const message = "check-schema: NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SECRET_KEY are not set — cannot check schema. Skipping (not a failure — this is expected in an environment with no database configured at all).";

    if (asJson) {
      console.log(JSON.stringify({ status: "skipped", reason: "no_supabase_config" }));
    } else {
      console.log(message);
    }

    process.exit(0);
  }

  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  const coreResults = await Promise.all(CORE_TABLES.map((table) => checkTable(client, table)));
  const optionalTableResults = await Promise.all(OPTIONAL_TABLES.map(({ table }) => checkTable(client, table)));
  const optionalColumnResults = await Promise.all(OPTIONAL_COLUMNS.map(({ table, column }) => checkColumn(client, table, column)));
  const optionalResults = [...optionalTableResults, ...optionalColumnResults];
  const optionalLabels = [...OPTIONAL_TABLES.map((o) => o.label), ...OPTIONAL_COLUMNS.map((o) => o.label)];

  const coreMissing = coreResults.filter((r) => r.status !== "OK");

  if (asJson) {
    console.log(JSON.stringify({ core: coreResults, optional: optionalResults, coreMissingCount: coreMissing.length }, null, 2));
  } else {
    console.log("CORE SCHEMA");
    for (const result of coreResults) {
      console.log(`  ${result.table.padEnd(30)} ${result.status}${result.detail ? ` (${result.detail})` : ""}`);
    }

    console.log("\nOPTIONAL CAPABILITIES");
    for (let i = 0; i < optionalResults.length; i += 1) {
      const result = optionalResults[i];
      const label = optionalLabels[i];
      const readiness = result.status === "OK" ? "READY" : result.status === "MISSING" ? "MISSING" : `ERROR (${result.detail})`;

      console.log(`  ${label.padEnd(35)} ${readiness}`);

      if (result.status === "MISSING") {
        console.log("                                     -> feature disabled/degraded (not a release blocker)");
      }
    }
  }

  if (coreMissing.length > 0) {
    console.error(`\nCORE SCHEMA MISSING: ${coreMissing.map((r) => r.table).join(", ")} — this IS a release blocker.`);

    if (failOnCoreMissing) {
      process.exit(1);
    }
  }

  process.exit(0);
}

main().catch((error) => {
  console.error("check-schema: unexpected failure:", error);
  process.exit(1);
});
