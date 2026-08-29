/**
 * Reusable source-run orchestration.
 *
 * The one entry point for actually executing an approved source:
 *
 *   load source -> require active -> require registered & environment-
 *   allowed -> friendly overlap pre-check -> runIngestion() -> (if
 *   succeeded) evaluateDeals() -> typed result
 *
 * Deliberately does NOT import requireAdmin(), React, formData, or
 * redirect() — it is callable today from an admin Server Action
 * (src/lib/admin/imports/actions.ts) and, unmodified, from a
 * future Cloudflare scheduled job. The caller owns authentication and
 * presentation; this module owns execution only.
 *
 * Server-only: touches `supabaseAdmin`, the ingestion engine, and the deal
 * evaluator, all of which are themselves server-only.
 */

import "server-only";

import { evaluateDeals } from "@/deals";
import { runIngestion } from "@/ingestion";
import { getRegisteredSource } from "@/ingestion/registry";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { recordOperationalEvent } from "@/operations/monitoring/record-event";

import { interpretDealEvaluationResult, shouldEvaluateDealsAfterImport } from "./evaluation-policy";
import { isOverlapConflict } from "./overlap";
import { checkSourcePreconditions } from "./preconditions";
import type { RunSourceResult } from "./types";

interface SourceRow {
  id: string;
  slug: string;
  name: string;
  is_active: boolean;
}

async function loadSourceById(sourceId: string): Promise<SourceRow | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("data_sources")
      .select("id, slug, name, is_active")
      .eq("id", sourceId)
      .maybeSingle();

    if (error) {
      console.error("[run-source] source lookup failed:", error.message);

      return null;
    }

    return (data as SourceRow | null) ?? null;
  } catch (error) {
    console.error("[run-source] source lookup threw:", error);

    return null;
  }
}

/**
 * The friendly, UX-only pre-check — catches the overwhelming majority of
 * overlaps before ever calling `runIngestion()`. It is NOT the concurrency
 * guarantee: two concurrent requests can both pass this check before either
 * inserts. The partial unique index from migration 0007 is the actual
 * guarantee — see isOverlapConflict, which handles that rare race.
 */
async function findInFlightRunId(dataSourceId: string): Promise<string | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("import_runs")
      .select("id")
      .eq("data_source_id", dataSourceId)
      .in("status", ["queued", "running"])
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error("[run-source] in-flight check failed:", error.message);

      return null;
    }

    return (data as { id: string } | null)?.id ?? null;
  } catch (error) {
    console.error("[run-source] in-flight check threw:", error);

    return null;
  }
}

export async function runRegisteredSource(sourceId: string): Promise<RunSourceResult> {
  const source = await loadSourceById(sourceId);

  if (!source) {
    return { status: "error", reason: "source_not_found", inFlightRunId: null };
  }

  const precondition = checkSourcePreconditions({ isActive: source.is_active, slug: source.slug });

  if (precondition !== null) {
    if (precondition === "source_not_configured") {
      // Cooldown-deduped (dedup-policy.ts) — an unconfigured source stays
      // unconfigured across every 5-minute tick until fixed, so this never
      // floods the log the way an un-deduped insert here would.
      await recordOperationalEvent({
        eventType: "source_not_configured",
        sourceId: source.id,
        summary: `Source "${source.name}" is active but not yet configured to run.`,
      });
    }

    return { status: "error", reason: precondition, inFlightRunId: null };
  }

  const registered = getRegisteredSource(source.slug);

  if (!registered) {
    // Unreachable given checkSourcePreconditions already confirmed
    // registration — kept for type-safety and defensive clarity, not a
    // path that should ever actually execute.
    return { status: "error", reason: "source_not_registered", inFlightRunId: null };
  }

  const preCheckInFlightId = await findInFlightRunId(source.id);

  if (preCheckInFlightId !== null) {
    return { status: "error", reason: "source_busy", inFlightRunId: preCheckInFlightId };
  }

  let ingestionResult;

  try {
    ingestionResult = await runIngestion(registered.createAdapter());
  } catch (error) {
    // runIngestion() is documented to never throw — every outcome comes
    // back as a typed IngestionResult. This is a defensive backstop only,
    // not a path this project's ingestion engine is expected to take.
    console.error("[run-source] runIngestion threw unexpectedly:", error);

    return { status: "error", reason: "internal_error", inFlightRunId: null };
  }

  if (isOverlapConflict(ingestionResult)) {
    const inFlightRunId = await findInFlightRunId(source.id);

    return { status: "error", reason: "source_busy", inFlightRunId };
  }

  if (ingestionResult.status === "failed") {
    // once_per_run-deduped by import_run_id — a retry creates a new run
    // (new id), so this can never suppress a genuinely new failure.
    await recordOperationalEvent({
      eventType: "source_import_failed",
      sourceId: source.id,
      importRunId: ingestionResult.runId,
      summary: `Import failed for "${source.name}".`,
      metadata: {
        received: ingestionResult.received,
        processed: ingestionResult.processed,
        errorCount: ingestionResult.errorCount,
      },
    });
  }

  const dealEvaluation = shouldEvaluateDealsAfterImport(ingestionResult.status)
    ? await (async () => {
        try {
          return interpretDealEvaluationResult(await evaluateDeals());
        } catch (error) {
          console.error("[run-source] evaluateDeals threw unexpectedly:", error);

          return { status: "failed" as const };
        }
      })()
    : ({ status: "skipped" } as const);

  if (dealEvaluation.status === "failed") {
    await recordOperationalEvent({
      eventType: "deal_evaluation_failed",
      sourceId: source.id,
      importRunId: ingestionResult.runId,
      summary: `Deal evaluation failed after a successful import for "${source.name}".`,
    });
  }

  return {
    status: "ok",
    sourceId: source.id,
    sourceSlug: source.slug,
    sourceName: source.name,
    importRunId: ingestionResult.runId,
    importStatus: ingestionResult.status,
    received: ingestionResult.received,
    processed: ingestionResult.processed,
    created: ingestionResult.created,
    updated: ingestionResult.updated,
    rejected: ingestionResult.rejected,
    errorCount: ingestionResult.errorCount,
    dealEvaluation,
  };
}
