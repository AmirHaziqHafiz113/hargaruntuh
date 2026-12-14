import { describe, expect, it } from "vitest";

import { PLANNER_MINUTE_MODULUS } from "@/discovery/config";
import { REFRESH } from "@/intelligence/config";

import { dueBackgroundWorkloads, dueMaintenanceTasks, selectBackgroundWorkload, type WorkloadSlot } from "./tick-policy";

const at = (hour: number, minute: number) => new Date(Date.UTC(2026, 9, 20, hour, minute, 0));

describe("tick-policy: deterministic background slots", () => {
  it("an ordinary minute selects nothing", () => {
    expect(selectBackgroundWorkload(at(12, 3))).toBeNull();
    expect(selectBackgroundWorkload(at(12, 5))).toBeNull();
  });

  it("each workload owns its documented slot", () => {
    expect(selectBackgroundWorkload(at(12, 0))).toBe("discovery-planner");
    expect(selectBackgroundWorkload(at(12, 30))).toBe("discovery-planner"); // planner outranks nothing here: 30 % 30 != 7
    expect(selectBackgroundWorkload(at(12, REFRESH.MINUTE_OFFSET))).toBe("market-intelligence");
    expect(selectBackgroundWorkload(at(12, 11))).toBe("shopee-refresh-enqueue");
    expect(selectBackgroundWorkload(at(3, 17))).toBe("intelligence-maintenance");
  });

  it("maintenance only has a slot in the retention hour (03) and the backfill hours (01, 07, 13, 19)", () => {
    const hours = Array.from({ length: 24 }, (_, hour) => hour).filter((hour) => selectBackgroundWorkload(at(hour, 17)) === "intelligence-maintenance");

    expect(hours).toEqual([1, 3, 7, 13, 19]);
    expect(dueMaintenanceTasks(at(3, 17))).toEqual({ retention: true, backfill: false });
    expect(dueMaintenanceTasks(at(7, 17))).toEqual({ retention: false, backfill: true });
    expect(dueMaintenanceTasks(at(10, 17))).toEqual({ retention: false, backfill: false });
  });

  it("slots are disjoint over a full day: no minute ever has two due workloads", () => {
    const counts = new Map<string, number>();

    for (let hour = 0; hour < 24; hour += 1) {
      for (let minute = 0; minute < 60; minute += 1) {
        const due = dueBackgroundWorkloads(at(hour, minute));

        expect(due.length).toBeLessThanOrEqual(1);

        for (const workload of due) counts.set(workload, (counts.get(workload) ?? 0) + 1);
      }
    }

    expect(counts.get("discovery-planner")).toBe(24 * (60 / PLANNER_MINUTE_MODULUS));
    expect(counts.get("market-intelligence")).toBe(24 * (60 / REFRESH.MINUTE_MODULUS));
    expect(counts.get("shopee-refresh-enqueue")).toBe(24 * 4);
    expect(counts.get("intelligence-maintenance")).toBe(5);
  });

  it("the large majority of minutes are ordinary (no background workload)", () => {
    let ordinary = 0;

    for (let minute = 0; minute < 60; minute += 1) {
      if (selectBackgroundWorkload(at(12, minute)) === null) ordinary += 1;
    }

    expect(ordinary).toBeGreaterThanOrEqual(45);
  });

  it("kill switches remove a workload's slot instead of wasting the tick", () => {
    expect(selectBackgroundWorkload(at(12, 0), { DISCOVERY_ENGINE_DISABLED: "true" })).toBeNull();
    expect(selectBackgroundWorkload(at(12, REFRESH.MINUTE_OFFSET), { MARKET_INTELLIGENCE_DISABLED: "true" })).toBeNull();
    expect(selectBackgroundWorkload(at(3, 17), { MARKET_INTELLIGENCE_DISABLED: "true" })).toBeNull();
  });

  it("collision: when two slots are due the HIGHER priority wins and the other waits for a later tick", () => {
    const always = (workload: WorkloadSlot["workload"]): WorkloadSlot => ({ workload, due: () => true });
    const slots = [always("market-intelligence"), always("shopee-refresh-enqueue")];

    expect(dueBackgroundWorkloads(at(12, 0), {}, slots)).toEqual(["market-intelligence", "shopee-refresh-enqueue"]);
    expect(selectBackgroundWorkload(at(12, 0), {}, slots)).toBe("market-intelligence");
  });
});
