/**
 * Writes the Apify Shopee verification outcome to EXISTING observability
 * storage — no new table, no migration:
 *
 *   - `import_runs.metadata.apifyShopeeVerification` — always (every outcome,
 *     including activated and no_candidates), merged into whatever metadata the
 *     run already has. The admin import-run detail renders it.
 *   - `operational_events` — ONLY for an unexpected failure, as the existing
 *     `deal_evaluation_failed` type tied to the import run. Safe, expected
 *     outcomes (deferred budget, weak, no evidence, AI unavailable, ...) are
 *     not failures and are NOT logged there: `operational_events.event_type`
 *     is a closed database CHECK list, so a dedicated "deferred" type would
 *     need a migration. Those outcomes live in the run metadata instead.
 *
 * Both writes are best-effort: any failure is logged (no secrets) and never
 * propagates — a successful import stays succeeded and the deal result is
 * unaffected.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";
import { recordOperationalEvent } from "@/operations/monitoring/record-event";
import type { RecordOperationalEventInput } from "@/operations/monitoring/types";

import { describeApifyVerificationResult, type ApifyShopeeVerificationReport } from "./apify-verification-report";

export interface ApifyObservabilityDeps {
  loadRunMetadata?: (runId: string) => Promise<Record<string, unknown> | null>;
  saveRunMetadata?: (runId: string, metadata: Record<string, unknown>) => Promise<boolean>;
  recordEvent?: (input: RecordOperationalEventInput) => Promise<{ recorded: boolean }>;
}

async function defaultLoadRunMetadata(runId: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabaseAdmin.from("import_runs").select("metadata").eq("id", runId).maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  const metadata = (data as { metadata: unknown } | null)?.metadata;

  return metadata !== null && typeof metadata === "object" && !Array.isArray(metadata) ? (metadata as Record<string, unknown>) : {};
}

async function defaultSaveRunMetadata(runId: string, metadata: Record<string, unknown>): Promise<boolean> {
  const { error } = await supabaseAdmin.from("import_runs").update({ metadata }).eq("id", runId);

  return !error;
}

export async function recordApifyVerificationOutcome(
  context: { runId: string; sourceId: string; runMetadata?: Record<string, unknown> },
  report: ApifyShopeeVerificationReport,
  deps: ApifyObservabilityDeps = {}
): Promise<{ metadataSaved: boolean; eventRecorded: boolean }> {
  const loadRunMetadata = deps.loadRunMetadata ?? defaultLoadRunMetadata;
  const saveRunMetadata = deps.saveRunMetadata ?? defaultSaveRunMetadata;
  const recordEvent = deps.recordEvent ?? recordOperationalEvent;

  let metadataSaved = false;
  let eventRecorded = false;

  try {
    // A run created by this invocation already knows its own metadata — skip the re-read (one request on a tight envelope).
    const existing = context.runMetadata ?? (await loadRunMetadata(context.runId)) ?? {};

    metadataSaved = await saveRunMetadata(context.runId, { ...existing, apifyShopeeVerification: report });

    if (!metadataSaved) {
      console.error("[shopee-apify] could not save the verification summary to the import run metadata.");
    }
  } catch (error) {
    console.error("[shopee-apify] saving the verification summary threw:", error instanceof Error ? error.message : "unknown error");
  }

  if (report.result === "failed") {
    try {
      const result = await recordEvent({
        eventType: "deal_evaluation_failed",
        sourceId: context.sourceId,
        importRunId: context.runId,
        summary: `Apify Shopee verification failed after a successful import. ${describeApifyVerificationResult("failed")}`,
        metadata: { verification: "apify_shopee", result: report.result, attempted: report.attempted, failed: report.counts.failed },
      });

      eventRecorded = result.recorded;
    } catch (error) {
      console.error("[shopee-apify] recording the verification failure event threw:", error instanceof Error ? error.message : "unknown error");
    }
  }

  return { metadataSaved, eventRecorded };
}
