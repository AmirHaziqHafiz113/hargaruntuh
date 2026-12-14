import { afterEach, describe, expect, it, vi } from "vitest";

import { meteredFetch, runWithScheduledEnvelope } from "@/lib/observability/request-meter";

import { formatCronTickLine, runCronPhase } from "./cron-phase";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("runCronPhase", () => {
  it("logs one structured line with the phase name, elapsed time and the request-meter delta", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    vi.stubGlobal("fetch", vi.fn(async () => new Response("ok")));

    const value = await runWithScheduledEnvelope(async () => {
      await meteredFetch("https://example.test/before");

      return runCronPhase("watcher", async () => {
        await meteredFetch("https://example.test/a");
        await meteredFetch("https://example.test/b");

        return 7;
      });
    });

    expect(value).toBe(7);
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0][0])).toMatch(/^\[cron-phase\] name=watcher elapsedMs=\d+ requests=2 outcome=ok$/);
  });

  it("outside a meter scope reports requests=unmetered", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await runCronPhase("x", async () => undefined);

    expect(String(log.mock.calls[0][0])).toContain("requests=unmetered");
  });

  it("logs outcome=error and rethrows unchanged — never including the error message (no secret can leak)", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const boom = new Error("token=sk-secret-123");

    await expect(runCronPhase("x", async () => { throw boom; })).rejects.toBe(boom);

    expect(String(log.mock.calls[0][0])).toMatch(/outcome=error$/);
    expect(String(log.mock.calls[0][0])).not.toContain("secret");
  });

  it("formats the end-of-tick line with BOTH counters, named unambiguously, and the hard-limit verdict", () => {
    expect(formatCronTickLine({ kind: "background", workload: "market-intelligence", skipped: ["watcher", "product-fallback"], elapsedMs: 120, requests: 9, reservedBudget: 33 })).toBe(
      "[cron-phase] name=tick kind=background workload=market-intelligence skipped=watcher,product-fallback elapsedMs=120 requests=9 " +
        "actualRequests=9 reservedBudget=33 hardLimit=42 actualRemaining=33 withinHardLimit=true"
    );
    expect(formatCronTickLine({ kind: "foreground", workload: null, skipped: [], elapsedMs: 5, requests: null })).toBe(
      "[cron-phase] name=tick kind=foreground workload=none skipped=none elapsedMs=5 requests=unmetered " +
        "actualRequests=unmetered reservedBudget=n/a hardLimit=42 actualRemaining=n/a withinHardLimit=unknown"
    );
  });

  it("reports an over-limit invocation loudly (withinHardLimit=false, remaining 0)", () => {
    const line = formatCronTickLine({ kind: "foreground", workload: null, skipped: [], elapsedMs: 1, requests: 43, reservedBudget: 15 });

    expect(line).toContain("actualRemaining=0 withinHardLimit=false");
    expect(line).toContain("reservedBudget=15");
  });
});
