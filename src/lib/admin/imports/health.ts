/**
 * Pure source-health derivation. No database, no clock dependency beyond
 * the `now` parameter — see src/lib/admin/imports/sources.ts for the
 * batched query that supplies its inputs.
 *
 * Wording rule (task requirement): every label here is operational, never
 * an infrastructure/connectivity claim. A source with no run in 24h is
 * "warning/stale", never "disconnected" or "offline" — HargaRuntuh polls
 * marketplaces on its own schedule; a quiet source is not necessarily a
 * broken one.
 *
 * Decision order (first match wins) — a source can technically satisfy more
 * than one condition (e.g. inactive AND its last run failed); the ordering
 * below is the one meaningful precedence:
 *   1. inactive       — `is_active = false` on the source itself.
 *   2. never-run      — active, but no `import_runs` row exists at all.
 *   3. running        — the latest run is still `queued`/`running`.
 *   4. attention      — the latest run is `failed` or `cancelled` (same
 *                        pairing already used for "needs-attention" on the
 *                        /admin overview dashboard's ingestion status).
 *   5. warning        — the latest run `succeeded`, but either (a) it
 *                        started more than 24h ago (stale), or (b) it
 *                        recorded system-level errors (`error_count > 0`).
 *                        Deliberately NOT triggered by `items_rejected`
 *                        alone — a successful run with rejected records is
 *                        normal, expected behaviour (see the rejection-vs-
 *                        failure rule for /admin/imports), not a source
 *                        health concern.
 *   6. healthy        — the latest run succeeded, recently, with no errors.
 */

import type { ImportRunStatus } from "@/ingestion/types";

import type { AdminSourceHealth } from "./types";

const HOURS_24_MS = 24 * 60 * 60 * 1000;

export interface SourceHealthInput {
  isActive: boolean;
  latestRunStatus: ImportRunStatus | null;
  latestRunStartedAt: string | null;
  latestRunErrorCount: number | null;
}

export function deriveSourceHealth(input: SourceHealthInput, now: Date = new Date()): AdminSourceHealth {
  if (!input.isActive) {
    return "inactive";
  }

  if (input.latestRunStatus === null || input.latestRunStartedAt === null) {
    return "never-run";
  }

  if (input.latestRunStatus === "queued" || input.latestRunStatus === "running") {
    return "running";
  }

  if (input.latestRunStatus === "failed" || input.latestRunStatus === "cancelled") {
    return "attention";
  }

  // Only "succeeded" remains.
  const startedMs = Date.parse(input.latestRunStartedAt);
  const isStale = !Number.isFinite(startedMs) || now.getTime() - startedMs > HOURS_24_MS;
  const hadErrors = (input.latestRunErrorCount ?? 0) > 0;

  if (isStale || hadErrors) {
    return "warning";
  }

  return "healthy";
}

export const SOURCE_HEALTH_LABELS: Record<AdminSourceHealth, string> = {
  healthy: "Sihat",
  warning: "Amaran",
  attention: "Perlu Perhatian",
  inactive: "Tidak Aktif",
  "never-run": "Belum Pernah Dijalankan",
  running: "Sedang Berjalan",
};
