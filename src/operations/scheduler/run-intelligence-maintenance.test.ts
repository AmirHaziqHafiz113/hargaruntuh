import { describe, expect, it, vi } from "vitest";

import { INTELLIGENCE_MAINTENANCE_RESERVED_COST, INTELLIGENCE_RECONCILE_RESERVED_COST, runIntelligenceMaintenance } from "./run-intelligence-maintenance";
import { createScheduledInvocationBudget } from "./scheduled-invocation-budget";

const at = (hour: number, minute = 17) => new Date(Date.UTC(2026, 9, 20, hour, minute, 0));

function deps() {
  return { retention: vi.fn(async () => 5), backfill: vi.fn(async () => ({ rowsWritten: 7 })) };
}

describe("runIntelligenceMaintenance", () => {
  it("retention runs only in the retention hour (03), never the backfill", async () => {
    const d = deps();

    expect(await runIntelligenceMaintenance(at(3), createScheduledInvocationBudget(), d)).toEqual({ status: "done", retentionDeleted: 5, backfilled: null });
    expect(d.retention).toHaveBeenCalledTimes(1);
    expect(d.backfill).not.toHaveBeenCalled();
  });

  it("backfill runs only in hours 01/07/13/19, never retention", async () => {
    for (const hour of [1, 7, 13, 19]) {
      const d = deps();

      expect(await runIntelligenceMaintenance(at(hour), createScheduledInvocationBudget(), d)).toEqual({ status: "done", retentionDeleted: null, backfilled: 7 });
      expect(d.retention).not.toHaveBeenCalled();
    }
  });

  it("an idle hour is a free no-op: nothing reserved, nothing queried", async () => {
    const d = deps();
    const budget = createScheduledInvocationBudget();

    expect(await runIntelligenceMaintenance(at(10), budget, d)).toEqual({ status: "skipped", reason: "nothing_due" });
    expect(budget.used).toBe(0);
    expect(d.retention).not.toHaveBeenCalled();
    expect(d.backfill).not.toHaveBeenCalled();
  });

  it("fails closed on the shared budget", async () => {
    const d = deps();

    expect(await runIntelligenceMaintenance(at(3), createScheduledInvocationBudget(INTELLIGENCE_MAINTENANCE_RESERVED_COST - 1), d)).toEqual({ status: "skipped", reason: "budget" });
    expect(d.retention).not.toHaveBeenCalled();
  });

  it("is idempotent when re-run: a backfill with nothing pending writes zero rows", async () => {
    const backfill = vi.fn().mockResolvedValueOnce({ rowsWritten: 3 }).mockResolvedValueOnce({ rowsWritten: 0 });
    const run = () => runIntelligenceMaintenance(at(7), createScheduledInvocationBudget(), { backfill });

    expect(await run()).toMatchObject({ backfilled: 3 });
    expect(await run()).toMatchObject({ backfilled: 0 });
  });

  it("contains a thrown sub-job", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect(await runIntelligenceMaintenance(at(3), createScheduledInvocationBudget(), { retention: vi.fn(async () => { throw new Error("db"); }) })).toEqual({ status: "error" });
  });
});

describe("runIntelligenceMaintenance — deal snapshot reconciliation rides the existing slot", () => {
  it("runs bounded, database-only reconciliation whenever the slot runs", async () => {
    const reconcile = vi.fn(async () => ({ updated: 2 }));

    expect(await runIntelligenceMaintenance(at(3), createScheduledInvocationBudget(), { ...deps(), reconcile })).toEqual({ status: "done", retentionDeleted: 5, backfilled: null, reconciled: 2 });
    expect(reconcile).toHaveBeenCalledTimes(1);
  });

  it("never runs on an idle hour (no new workload)", async () => {
    const reconcile = vi.fn(async () => ({ updated: 1 }));

    await runIntelligenceMaintenance(at(10), createScheduledInvocationBudget(), { ...deps(), reconcile });
    expect(reconcile).not.toHaveBeenCalled();
  });

  it("a tight budget skips ONLY the reconciliation; retention still runs", async () => {
    const reconcile = vi.fn(async () => ({ updated: 1 }));
    const d = deps();
    const result = await runIntelligenceMaintenance(at(3), createScheduledInvocationBudget(INTELLIGENCE_MAINTENANCE_RESERVED_COST + INTELLIGENCE_RECONCILE_RESERVED_COST - 1), { ...d, reconcile });

    expect(result).toEqual({ status: "done", retentionDeleted: 5, backfilled: null });
    expect(d.retention).toHaveBeenCalledTimes(1);
    expect(reconcile).not.toHaveBeenCalled();
  });

  it("a reconciliation failure never fails the maintenance pass", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    expect(await runIntelligenceMaintenance(at(3), createScheduledInvocationBudget(), { ...deps(), reconcile: vi.fn(async () => { throw new Error("db"); }) })).toEqual({ status: "done", retentionDeleted: 5, backfilled: null });
  });
});
