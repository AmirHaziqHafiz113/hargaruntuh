/**
 * Scheduler pass for Price & Market Intelligence housekeeping: the daily observation retention sweep and the
 * DB-only backfill of stored deal evidence. DB only — no retailer, Tavily, Apify or DeepSeek call.
 *
 * Why separate from the live refresh (run-market-intelligence.ts): both are bounded but not free (a retention
 * select+delete, a backfill read of recent deals' evidence JSON), so they get their OWN slot (tick-policy.ts) and
 * never share an invocation with a live product refresh.
 *
 * Due-driven and cheap when idle:
 *   - the slot only exists in the hours where a sub-job is due (tick-policy.ts → dueMaintenanceTasks), so on every
 *     other tick this module is never even loaded;
 *   - retention is a single bounded delete batch (RETENTION.DELETE_BATCH) — repeated runs keep draining the backlog;
 *   - backfill is bounded (30 newest deals) and idempotent: a product with an intelligence state row is skipped
 *     and, after writing, is marked so it is never folded in twice; a pass with nothing pending writes nothing.
 * Fail-closed on the shared budget, never throws.
 *
 * Snapshot reconciliation rides on the same slot (so no new workload): whenever the slot runs, a bounded, database-only
 * pass refreshes active deals' intelligence snapshots from stored observations (see intelligence/reconcile.ts). It
 * reserves its own cost separately, so a tight budget can skip it WITHOUT losing retention/backfill.
 */

import "server-only";

import { dueMaintenanceTasks } from "./tick-policy";
import type { ScheduledInvocationBudget } from "./scheduled-invocation-budget";

/**
 * Reconciliation worst case (candidate products, deals, observations, then history + write for at most 2 deals). Kept as a
 * literal HERE on purpose: importing it from intelligence/reconcile would put the whole fusion graph in the cron entry
 * bundle (see intelligence/reconcile-isolation.test.ts); a test pins it to the real constant.
 */
export const INTELLIGENCE_RECONCILE_RESERVED_COST = 7;

/** Retention: select + delete. Backfill: deals read, states read, known-hosts read, upsert, mark. */
export const INTELLIGENCE_MAINTENANCE_RESERVED_COST = 8;

export type IntelligenceMaintenanceResult =
  | { status: "skipped"; reason: "nothing_due" | "budget" }
  | { status: "done"; retentionDeleted: number | null; backfilled: number | null; reconciled?: number }
  | { status: "error" };

export async function runIntelligenceMaintenance(
  now: Date,
  budget: ScheduledInvocationBudget,
  deps: { retention?: (now: Date) => Promise<number | null>; backfill?: () => Promise<{ rowsWritten: number }>; reconcile?: (now: Date) => Promise<{ updated: number }> } = {}
): Promise<IntelligenceMaintenanceResult> {
  const tasks = dueMaintenanceTasks(now);

  if (!tasks.retention && !tasks.backfill) {
    return { status: "skipped", reason: "nothing_due" };
  }

  if (!budget.reserve(INTELLIGENCE_MAINTENANCE_RESERVED_COST)) {
    return { status: "skipped", reason: "budget" };
  }

  try {
    let retentionDeleted: number | null = null;
    let backfilled: number | null = null;

    if (tasks.retention) {
      retentionDeleted = await (deps.retention ?? (async (at: Date) => (await import("@/intelligence/repository")).deleteExpiredObservations(at)))(now);
    }

    if (tasks.backfill) {
      backfilled = (await (deps.backfill ?? (async () => (await import("@/intelligence/backfill")).backfillObservationsFromDeals({ now })))()).rowsWritten;
    }

    let reconciled: number | undefined;

    if (budget.reserve(INTELLIGENCE_RECONCILE_RESERVED_COST)) {
      try {
        reconciled = (await (deps.reconcile ?? (async (at: Date) => (await import("@/intelligence/reconcile")).reconcileDealSnapshots({ now: at })))(now)).updated;
      } catch (error) {
        console.warn("[intelligence] snapshot reconciliation failed:", error instanceof Error ? error.message : "unknown error");
      }
    }

    console.log(`[intelligence] maintenance retentionDeleted=${retentionDeleted ?? "n/a"} backfilled=${backfilled ?? "n/a"} reconciled=${reconciled ?? "n/a"}`);

    return { status: "done", retentionDeleted, backfilled, ...(reconciled !== undefined ? { reconciled } : {}) };
  } catch (error) {
    console.error("[scheduler] intelligence maintenance pass threw unexpectedly:", error instanceof Error ? error.message : "unknown error");

    return { status: "error" };
  }
}
