import { describe, expect, it, vi } from "vitest";

import { PLANNER_MINUTE_MODULUS, PLANNER_RESERVED_COST } from "@/discovery/config";

import { runDiscoveryPlanning } from "./run-discovery-planning";
import { createScheduledInvocationBudget } from "./scheduled-invocation-budget";

const atMinute = (minute: number) => new Date(Date.UTC(2026, 9, 20, 3, minute, 0));

describe("runDiscoveryPlanning (scheduler pass)", () => {
  it("runs only on ticks whose minute is a multiple of the modulus", async () => {
    const plan = vi.fn(async () => ({ status: "already_planned" as const }));

    for (let minute = 0; minute < 60; minute += 1) {
      await runDiscoveryPlanning(atMinute(minute), createScheduledInvocationBudget(), { plan });
    }

    expect(plan).toHaveBeenCalledTimes(60 / PLANNER_MINUTE_MODULUS);
  });

  it("is gated by the whole-invocation budget: no headroom -> skipped, nothing planned", async () => {
    const budget = createScheduledInvocationBudget(PLANNER_RESERVED_COST - 1);
    const plan = vi.fn();

    expect(await runDiscoveryPlanning(atMinute(10), budget, { plan })).toEqual({ status: "skipped", reason: "budget" });
    expect(plan).not.toHaveBeenCalled();
  });

  it("reserves its cost from the shared budget so later stages see it", async () => {
    const budget = createScheduledInvocationBudget();

    await runDiscoveryPlanning(atMinute(10), budget, { plan: vi.fn(async () => ({ status: "already_planned" as const })) });

    expect(budget.used).toBe(PLANNER_RESERVED_COST);
  });

  it("the kill switch skips it entirely", async () => {
    const plan = vi.fn();

    expect(await runDiscoveryPlanning(atMinute(10), createScheduledInvocationBudget(), { plan, env: { DISCOVERY_ENGINE_DISABLED: "true" } })).toEqual({ status: "skipped", reason: "disabled" });
    expect(plan).not.toHaveBeenCalled();
  });

  it("never throws: a planner failure is contained", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect(await runDiscoveryPlanning(atMinute(10), createScheduledInvocationBudget(), { plan: vi.fn(async () => { throw new Error("boom"); }) })).toEqual({ status: "error" });
  });
});
