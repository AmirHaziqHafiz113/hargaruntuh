/**
 * Retry lookup for /admin/imports. The retryable-status predicate itself
 * lives in ./retry-policy.ts (pure, no database) so it can be unit tested
 * without a Supabase client — this file is only the DB read.
 *
 * Retry never mutates the historical run: it only reads the run's current
 * status and its `data_source_id`, then hands that source id to
 * `runRegisteredSource()` (run-source.ts) to start a genuinely NEW run. The
 * old row's id, status, and every counter are left exactly as they are.
 */

import "server-only";

import type { ImportRunStatus } from "@/ingestion/types";
import { supabaseAdmin } from "@/lib/supabase-admin";

export interface ImportRunForRetry {
  status: ImportRunStatus;
  dataSourceId: string;
}

export type LoadImportRunForRetryResult =
  | { status: "ok"; run: ImportRunForRetry }
  | { status: "not_found" }
  | { status: "error" };

/**
 * Minimal, purpose-built lookup — deliberately NOT the richer read-only
 * /admin/imports query layer (src/lib/admin/imports/*), which is a
 * different feature with its own joins/pagination concerns unrelated to
 * this mutation's needs. This only needs a run's current status and which
 * source to re-run.
 */
export async function loadImportRunForRetry(runId: string): Promise<LoadImportRunForRetryResult> {
  try {
    const { data, error } = await supabaseAdmin
      .from("import_runs")
      .select("status, data_source_id")
      .eq("id", runId)
      .maybeSingle();

    if (error) {
      console.error("[retry] import run lookup failed:", error.message);

      return { status: "error" };
    }

    if (!data) {
      return { status: "not_found" };
    }

    const row = data as { status: ImportRunStatus; data_source_id: string };

    return { status: "ok", run: { status: row.status, dataSourceId: row.data_source_id } };
  } catch (error) {
    console.error("[retry] import run lookup threw:", error);

    return { status: "error" };
  }
}
