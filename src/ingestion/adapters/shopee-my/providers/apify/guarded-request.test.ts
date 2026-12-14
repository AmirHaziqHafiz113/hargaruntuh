import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ApifyUsageRow } from "@/lib/observability/usage-events";

import type { FetchLike } from "./client";
import type { ApifyShopeeConfig } from "./configuration";
import { ApifyBudgetError, normalizeKeywordForLedger, runBudgetedApifyRequest } from "./guarded-request";

const TOKEN = "SECRET-APIFY-TOKEN-DO-NOT-LEAK";
const CONFIG: ApifyShopeeConfig = { apiToken: TOKEN, actorId: "xtracto~shopee-search", maxProducts: 10, fetchDetail: false };
const INPUT = { country: "my", mode: "keyword", keyword: "  Wireless   EARBUDS ", maxProducts: 10, fetchDetail: false } as const;
const NOW = () => new Date("2026-10-15T12:00:00.000Z");

function usageRows(rows: Array<Record<string, unknown>>): () => Promise<{ status: "ok"; value: ApifyUsageRow[] }> {
  return async () => ({
    status: "ok",
    value: rows.map((metadata) => ({ status: "ok", event_count: 1, occurred_at: "2026-10-03T00:00:00.000Z", metadata })),
  });
}

function setup(options: { spent?: number; fetchResponse?: () => Promise<Response>; reserve?: () => Promise<number | null> } = {}) {
  const fetchSpy = vi.fn<FetchLike>(options.fetchResponse ?? (async () => new Response(JSON.stringify([{ item_id: 1 }, { item_id: 2 }]), { status: 200 })));
  const reserveEvent = vi.fn(options.reserve ?? (async () => 42));
  const finalizeEvent = vi.fn(async () => true);
  const loadUsageRows = vi.fn(options.spent === undefined ? usageRows([]) : usageRows([{ estimatedCostUsd: options.spent }]));

  return {
    fetchSpy,
    reserveEvent,
    finalizeEvent,
    loadUsageRows,
    deps: { fetchImpl: fetchSpy, reserveEvent, finalizeEvent, loadUsageRows, now: NOW, env: {} },
  };
}

const realFetch = vi.fn(() => {
  throw new Error("real network call attempted in test");
});

beforeEach(() => {
  vi.stubGlobal("fetch", realFetch);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  realFetch.mockClear();
});

describe("runBudgetedApifyRequest — allowed", () => {
  it("makes exactly ONE Apify request and records exactly ONE usage event (reserved, then finalized in place)", async () => {
    const t = setup({ spent: 4.2 });

    const rows = await runBudgetedApifyRequest(CONFIG, INPUT, t.deps);

    expect(rows).toHaveLength(2);
    expect(t.fetchSpy).toHaveBeenCalledTimes(1);
    expect(t.loadUsageRows).toHaveBeenCalledTimes(1);
    expect(t.reserveEvent).toHaveBeenCalledTimes(1);
    expect(t.finalizeEvent).toHaveBeenCalledTimes(1);
    expect(realFetch).not.toHaveBeenCalled();
  });

  it("reserves BEFORE the Apify request and finalizes after it", async () => {
    const order: string[] = [];
    const t = setup({ fetchResponse: async () => { order.push("apify"); return new Response("[]", { status: 200 }); } });

    t.reserveEvent.mockImplementation(async () => { order.push("reserve"); return 7; });
    t.finalizeEvent.mockImplementation(async () => { order.push("finalize"); return true; });

    await runBudgetedApifyRequest(CONFIG, INPUT, t.deps);

    expect(order).toEqual(["reserve", "apify", "finalize"]);
  });

  it("records an apify/shopee_search event with safe, honest metadata (estimated cost, actual unknown)", async () => {
    const t = setup({ spent: 1 });

    await runBudgetedApifyRequest(CONFIG, INPUT, t.deps);

    expect(t.reserveEvent).toHaveBeenCalledWith(expect.objectContaining({ service: "apify", operation: "shopee_search", status: "reserved", inputUnits: 10 }));
    expect(t.finalizeEvent).toHaveBeenCalledWith(42, {
      status: "ok",
      outputUnits: 2,
      latencyMs: expect.any(Number),
      metadata: {
        actorId: "xtracto~shopee-search",
        maxProducts: 10,
        fetchDetail: false,
        keyword: "wireless earbuds",
        estimatedCostUsd: 0.15,
        actualCostUsd: null,
        budgetUsd: 4.5,
        spentBeforeUsd: 1,
        costBasis: "estimated",
        succeeded: true,
        resultCount: 2,
      },
    });
  });

  it("never puts the token, headers or request body in the ledger (reserve, finalize, logs)", async () => {
    const t = setup();

    await runBudgetedApifyRequest(CONFIG, INPUT, t.deps);

    const everything = JSON.stringify([t.reserveEvent.mock.calls, t.finalizeEvent.mock.calls, (console.warn as ReturnType<typeof vi.fn>).mock.calls, (console.error as ReturnType<typeof vi.fn>).mock.calls]);

    expect(everything).not.toContain(TOKEN);
    expect(everything.toLowerCase()).not.toContain("authorization");
    expect(everything.toLowerCase()).not.toContain("bearer");
  });

  it("a failed finalize never fails the request and never triggers another Apify call", async () => {
    const t = setup();

    t.finalizeEvent.mockResolvedValue(false);

    await expect(runBudgetedApifyRequest(CONFIG, INPUT, t.deps)).resolves.toHaveLength(2);
    expect(t.fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe("runBudgetedApifyRequest — blocked / fail-closed (zero Apify requests)", () => {
  it("blocks a call that would exceed the $4.50 budget, before any network call or ledger write", async () => {
    const t = setup({ spent: 4.4 });

    const error = await runBudgetedApifyRequest(CONFIG, INPUT, t.deps).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApifyBudgetError);
    expect((error as ApifyBudgetError).reason).toBe("apify_monthly_budget_exceeded");
    expect(t.fetchSpy).not.toHaveBeenCalled();
    expect(t.reserveEvent).not.toHaveBeenCalled();
    expect(realFetch).not.toHaveBeenCalled();
    expect(String((error as Error).message)).not.toContain(TOKEN);
  });

  it("allows the exact boundary ($4.35 + $0.15 = $4.50)", async () => {
    const t = setup({ spent: 4.35 });

    await runBudgetedApifyRequest(CONFIG, INPUT, t.deps);

    expect(t.fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("fails closed when the budget reader fails — no Apify request", async () => {
    const t = setup();

    t.loadUsageRows.mockRejectedValue(new Error("db down"));

    const error = await runBudgetedApifyRequest(CONFIG, INPUT, t.deps).catch((e: unknown) => e);

    expect((error as ApifyBudgetError).reason).toBe("apify_budget_check_unavailable");
    expect(t.fetchSpy).not.toHaveBeenCalled();
  });

  it("fails closed when budget data is missing (ledger table unavailable)", async () => {
    const t = setup();

    t.loadUsageRows.mockResolvedValue({ status: "unavailable" } as never);

    expect(((await runBudgetedApifyRequest(CONFIG, INPUT, t.deps).catch((e: unknown) => e)) as ApifyBudgetError).reason).toBe("apify_budget_check_unavailable");
    expect(t.fetchSpy).not.toHaveBeenCalled();
  });

  it("fails closed on an unusable budget configuration", async () => {
    const t = setup();

    const error = await runBudgetedApifyRequest(CONFIG, INPUT, { ...t.deps, env: { APIFY_MONTHLY_BUDGET_USD: "lots" } }).catch((e: unknown) => e);

    expect((error as ApifyBudgetError).reason).toBe("apify_budget_check_unavailable");
    expect(t.loadUsageRows).not.toHaveBeenCalled();
    expect(t.fetchSpy).not.toHaveBeenCalled();
  });

  it("fails closed when the usage reservation cannot be recorded — a paid call must never be invisible to the ledger", async () => {
    const t = setup({ reserve: async () => null });

    const error = await runBudgetedApifyRequest(CONFIG, INPUT, t.deps).catch((e: unknown) => e);

    expect((error as ApifyBudgetError).reason).toBe("apify_budget_check_unavailable");
    expect(t.fetchSpy).not.toHaveBeenCalled();
  });

  it("honours a custom estimated run cost and monthly budget from the environment", async () => {
    const t = setup({ spent: 1.9 });

    const blocked = await runBudgetedApifyRequest(CONFIG, INPUT, { ...t.deps, env: { APIFY_MONTHLY_BUDGET_USD: "2", APIFY_ESTIMATED_RUN_COST_USD: "0.2" } }).catch((e: unknown) => e);

    expect((blocked as ApifyBudgetError).reason).toBe("apify_monthly_budget_exceeded");
    expect(t.fetchSpy).not.toHaveBeenCalled();
  });
});

describe("runBudgetedApifyRequest — failed requests are recorded honestly", () => {
  it.each([
    ["a 401 rejection (never started a run)", () => new Response("no", { status: 401 }), "http_error", "not_charged"],
    ["a 500 (a run may have started)", () => new Response("no", { status: 500 }), "http_error", "possibly_charged"],
    ["a 408 run timeout (run started)", () => new Response("no", { status: 408 }), "http_error", "possibly_charged"],
    ["a 200 with an unusable body (run completed)", () => new Response(JSON.stringify({ not: "array" }), { status: 200 }), "invalid_response", "estimated"],
  ])("%s", async (_label, makeResponse, status, costBasis) => {
    const t = setup({ fetchResponse: async () => makeResponse() });

    await expect(runBudgetedApifyRequest(CONFIG, INPUT, t.deps)).rejects.toThrow();

    expect(t.fetchSpy).toHaveBeenCalledTimes(1);
    expect(t.finalizeEvent).toHaveBeenCalledWith(42, expect.objectContaining({ status, metadata: expect.objectContaining({ costBasis, succeeded: false, actualCostUsd: null }) }));
  });

  it("a network failure is recorded as possibly charged (never a falsely-known $0) and surfaces without leaking the token", async () => {
    const t = setup({ fetchResponse: async () => { throw new Error(`socket hang up for Bearer ${TOKEN}`); } });

    const error = (await runBudgetedApifyRequest(CONFIG, INPUT, t.deps).catch((e: unknown) => e)) as Error;

    expect(t.finalizeEvent).toHaveBeenCalledWith(42, expect.objectContaining({ status: "network_error", metadata: expect.objectContaining({ costBasis: "possibly_charged" }) }));
    expect(error.message).not.toContain(TOKEN);
    expect(JSON.stringify(t.finalizeEvent.mock.calls)).not.toContain(TOKEN);
  });
});

describe("normalizeKeywordForLedger", () => {
  it("lowercases, collapses whitespace and bounds the length", () => {
    expect(normalizeKeywordForLedger("  Wireless   EARBUDS ")).toBe("wireless earbuds");
    expect(normalizeKeywordForLedger("x".repeat(500))).toHaveLength(80);
  });
});

describe("runBudgetedApifyRequest — request-meter probe (default fetch path)", () => {
  it("under an armed meter the Apify call goes through meteredFetch and is observed (no extra request is made to prove it)", async () => {
    const { runWithRequestMeter } = await import("@/lib/observability/request-meter");
    const t = setup({ spent: 0 });
    const apifyFetch = vi.fn(async () => new Response(JSON.stringify([{ item_id: 1 }]), { status: 200 }));

    vi.stubGlobal("fetch", apifyFetch);

    await runWithRequestMeter(40, async (meter) => {
      meter.arm();

      const rows = await runBudgetedApifyRequest(CONFIG, INPUT, { ...t.deps, fetchImpl: undefined });

      expect(rows).toHaveLength(1);
      expect(meter.hostsSeen.has("api.apify.com")).toBe(true);
      expect(meter.count).toBe(1);
    });

    expect(apifyFetch).toHaveBeenCalledTimes(1);
  });
});
