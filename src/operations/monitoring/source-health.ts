/**
 * Pure operational-source-health derivation for /admin/operations —
 * deliberately separate from src/lib/admin/imports/health.ts's
 * AdminSourceHealth (a 6-value vocabulary tuned for /admin/sources' own
 * "healthy/warning/attention/inactive/never-run/running" framing). This
 * task asks for a different, 7-value vocabulary (adds "stale" and "not
 * configured" as their own first-class states, and folds "never run" into
 * "healthy" rather than giving it a distinct bucket) — rather than
 * overload the existing type/labels with a second meaning, this is its own
 * small module. Both derivations are pure and read from the SAME
 * underlying source/import data; neither duplicates a database query (see
 * src/lib/admin/operations/queries.ts, which reuses
 * src/lib/admin/imports/sources.ts's already N+1-safe two-query fetch).
 *
 * Reuses src/operations/imports/stale.ts's isStaleImportRun() directly for
 * the "stale" state — the exact same 30-minute threshold /admin/imports
 * already uses, not a second, differently-tuned staleness rule.
 */

import type { ImportRunStatus } from "@/ingestion/types";
import { isStaleImportRun } from "@/operations/imports/stale";

export const OPERATIONAL_SOURCE_HEALTH_STATUSES = [
  "healthy",
  "attention",
  "stale",
  "running",
  "failed",
  "not_configured",
  "inactive",
] as const;

export type OperationalSourceHealthStatus = (typeof OPERATIONAL_SOURCE_HEALTH_STATUSES)[number];

export interface OperationalSourceHealthInput {
  isActive: boolean;
  /** From the ingestion registry's checkConfiguration() — pure, no query (src/ingestion/registry.ts). */
  isConfigured: boolean;
  latestRunStatus: ImportRunStatus | null;
  latestRunStartedAt: string | null;
  /** Null when the latest run predates heartbeat tracking, or is `queued` (no heartbeat concept yet — see stale.ts's own doc). */
  latestRunHeartbeatAt: string | null;
  latestRunErrorCount: number | null;
}

/**
 * Decision order (first match wins):
 *   1. inactive        — `is_active = false`.
 *   2. not_configured   — active, but the registry reports this source's
 *                          required configuration is incomplete (e.g.
 *                          shopee-my today, waiting on real credentials).
 *   3. healthy          — active + configured, but no run has ever
 *                          happened yet. Nothing is wrong; there is simply
 *                          nothing to report on yet.
 *   4. stale | running  — the latest run is still `queued`/`running`;
 *                          "stale" when isStaleImportRun() says its
 *                          liveness signal is older than the 30-minute
 *                          threshold, "running" otherwise.
 *   5. failed           — the latest run's own status is `failed`.
 *   6. attention        — the latest run was `cancelled` (worth a look —
 *                          most often a stuck-run recovery, occasionally
 *                          an admin-requested cancellation) OR it
 *                          `succeeded` but recorded system-level errors
 *                          (`error_count > 0`). Deliberately NOT triggered
 *                          by `items_rejected` alone — see
 *                          src/lib/admin/imports/health.ts's identical
 *                          rule for why a successful run with rejected
 *                          records is normal, not a health concern.
 *   7. healthy          — the latest run succeeded with no errors.
 */
export function deriveOperationalSourceHealth(
  input: OperationalSourceHealthInput,
  now: Date = new Date()
): OperationalSourceHealthStatus {
  if (!input.isActive) {
    return "inactive";
  }

  if (!input.isConfigured) {
    return "not_configured";
  }

  if (input.latestRunStatus === null || input.latestRunStartedAt === null) {
    return "healthy";
  }

  if (input.latestRunStatus === "queued" || input.latestRunStatus === "running") {
    const stale = isStaleImportRun(
      { status: input.latestRunStatus, startedAt: input.latestRunStartedAt, heartbeatAt: input.latestRunHeartbeatAt },
      now
    );

    return stale ? "stale" : "running";
  }

  if (input.latestRunStatus === "failed") {
    return "failed";
  }

  if (input.latestRunStatus === "cancelled") {
    return "attention";
  }

  // Only "succeeded" remains.
  return (input.latestRunErrorCount ?? 0) > 0 ? "attention" : "healthy";
}

/** Malay labels — matches every other admin-facing status label in this codebase (see src/lib/admin/imports/health.ts's SOURCE_HEALTH_LABELS). */
export const OPERATIONAL_SOURCE_HEALTH_LABELS: Record<OperationalSourceHealthStatus, string> = {
  healthy: "Sihat",
  attention: "Perlu Perhatian",
  stale: "Lapuk",
  running: "Sedang Berjalan",
  failed: "Gagal",
  not_configured: "Belum Dikonfigurasi",
  inactive: "Tidak Aktif",
};
