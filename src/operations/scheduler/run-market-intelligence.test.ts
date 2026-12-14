import { describe, expect, it, vi } from "vitest";

import { REFRESH } from "@/intelligence/config";
import { meteredFetch, runWithScheduledEnvelope } from "@/lib/observability/request-meter";

import { runMarketIntelligence } from "./run-market-intelligence";
import { createScheduledInvocationBudget } from "./scheduled-invocation-budget";

const at = (hour: number, minute: number) => new Date(Date.UTC(2026, 9, 20, hour, minute, 0));
const job = () => vi.fn(async () => ({ status: "refreshed" as const, productId: "p1", observationsStored: 2, interest: "active_deal" }));

describe("runMarketIntelligence (scheduler pass)", () => {
  it("runs only on the configured tick (one in REFRESH.MINUTE_MODULUS)", async () => {
    const run = job();
    let ran = 0;

    for (let minute = 0; minute < 60; minute += 1) {
      const result = await runMarketIntelligence(at(10, minute), createScheduledInvocationBudget(), { job: run });

      if (result.status === "done") ran += 1;
    }

    expect(ran).toBe(60 / REFRESH.MINUTE_MODULUS);
    expect(run).toHaveBeenCalledTimes(ran);
    expect(at(10, REFRESH.MINUTE_OFFSET).getUTCMinutes()).toBe(REFRESH.MINUTE_OFFSET);
  });

  it("is fail-closed on the shared budget: no headroom -> skipped, no acquisition", async () => {
    const run = job();

    expect(await runMarketIntelligence(at(10, REFRESH.MINUTE_OFFSET), createScheduledInvocationBudget(REFRESH.JOB_RESERVED_COST - 1), { job: run })).toEqual({ status: "skipped", reason: "budget" });
    expect(run).not.toHaveBeenCalled();
  });

  it("is fail-closed on the REAL request meter: when the invocation has already used too much of the 42 envelope it does not start", async () => {
    const run = job();

    vi.stubGlobal("fetch", vi.fn(async () => new Response("ok")));

    await runWithScheduledEnvelope(async () => {
      // The invocation has already spent more than leaves room for the job's worst case.
      for (let i = 0; i < 42 - REFRESH.JOB_RESERVED_COST + 1; i += 1) await meteredFetch("https://example.test/x");

      expect(await runMarketIntelligence(at(10, REFRESH.MINUTE_OFFSET), createScheduledInvocationBudget(), { job: run })).toEqual({ status: "skipped", reason: "envelope" });
    });

    vi.unstubAllGlobals();
    expect(run).not.toHaveBeenCalled();
  });

  it("with enough meter headroom it runs, and reserves its worst case from the shared budget", async () => {
    const run = job();
    const budget = createScheduledInvocationBudget();

    await runWithScheduledEnvelope(async () => {
      expect((await runMarketIntelligence(at(10, REFRESH.MINUTE_OFFSET), budget, { job: run })).status).toBe("done");
    });

    expect(budget.used).toBe(REFRESH.JOB_RESERVED_COST);
    expect(REFRESH.JOB_RESERVED_COST).toBeLessThan(42);
  });

  it("the kill switch disables it; a thrown job is contained", async () => {
    expect(await runMarketIntelligence(at(10, REFRESH.MINUTE_OFFSET), createScheduledInvocationBudget(), { job: job(), env: { MARKET_INTELLIGENCE_DISABLED: "true" } })).toEqual({ status: "skipped", reason: "disabled" });

    vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect(await runMarketIntelligence(at(10, REFRESH.MINUTE_OFFSET), createScheduledInvocationBudget(), { job: vi.fn(async () => { throw new Error("x"); }) })).toEqual({ status: "error" });
  });
});
