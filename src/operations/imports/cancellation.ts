/**
 * Cooperative cancellation REQUEST — never an immediate state change. This
 * only ever sets `cancellation_requested_at`; the running worker is what
 * actually stops the import and writes the terminal `cancelled` status, at
 * its own next safe boundary (src/ingestion/ingest.ts).
 */

import "server-only";

import type { ImportRunStatus } from "@/ingestion/types";
import { supabaseAdmin } from "@/lib/supabase-admin";

export type RequestCancellationOutcome =
  | "requested"
  | "already_requested"
  | "not_in_flight"
  | "not_found"
  | "error";

/**
 * Conditional update: only sets `cancellation_requested_at` when the run is
 * still `queued`/`running` AND no request exists yet. When zero rows match,
 * a follow-up read distinguishes WHY (already requested vs. no longer
 * in-flight vs. genuinely missing) so the action can return an accurate
 * message rather than a generic failure.
 */
export async function requestRunCancellation(runId: string): Promise<RequestCancellationOutcome> {
  try {
    const { data, error } = await supabaseAdmin
      .from("import_runs")
      .update({ cancellation_requested_at: new Date().toISOString() })
      .eq("id", runId)
      .in("status", ["queued", "running"] satisfies ImportRunStatus[])
      .is("cancellation_requested_at", null)
      .select("id");

    if (error) {
      console.error("[cancellation] request failed:", error.message);

      return "error";
    }

    if ((data ?? []).length > 0) {
      return "requested";
    }

    const { data: current, error: readError } = await supabaseAdmin
      .from("import_runs")
      .select("status, cancellation_requested_at")
      .eq("id", runId)
      .maybeSingle();

    if (readError) {
      console.error("[cancellation] follow-up read failed:", readError.message);

      return "error";
    }

    if (!current) {
      return "not_found";
    }

    const row = current as { status: ImportRunStatus; cancellation_requested_at: string | null };

    if (row.status !== "queued" && row.status !== "running") {
      return "not_in_flight";
    }

    return "already_requested";
  } catch (error) {
    console.error("[cancellation] request threw:", error);

    return "error";
  }
}
