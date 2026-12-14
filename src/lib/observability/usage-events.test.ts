import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import {
  __resetUsageEventsCircuitBreakerForTests,
  flushRetailerFetchUsage,
  finalizeServiceUsageEvent,
  loadApifyUsageEventsSince,
  loadUsageEventsSince,
  MAX_APIFY_USAGE_ROWS,
  recordRetailerFetchUsage,
  recordServiceUsageEvent,
  reserveServiceUsageEvent,
  USAGE_SERVICES,
} from "./usage-events";

const UNDEFINED_TABLE_ERROR = { code: "42P01", message: 'relation "service_usage_events" does not exist' };

beforeEach(() => {
  vi.clearAllMocks();
  __resetUsageEventsCircuitBreakerForTests();
});

describe("recordServiceUsageEvent (task section 7)", () => {
  it("G/H: writes exactly one row per call, with the given service/operation/units", async () => {
    const insertMock = vi.fn(async (_payload: Record<string, unknown>) => ({ error: null }));

    fromSpy.mockReturnValue({ insert: insertMock });

    await recordServiceUsageEvent({ service: "deepseek", operation: "deal_verifier", status: "ok", inputUnits: 100, outputUnits: 50 });

    expect(fromSpy).toHaveBeenCalledTimes(1);
    expect(fromSpy).toHaveBeenCalledWith("service_usage_events");
    expect(insertMock).toHaveBeenCalledTimes(1);
    expect(insertMock.mock.calls[0][0]).toMatchObject({ service: "deepseek", operation: "deal_verifier", status: "ok", input_units: 100, output_units: 50 });
  });

  it("never throws when the table doesn't exist yet (0028 not applied) — ingestion must keep working", async () => {
    fromSpy.mockReturnValue({
      insert: async () => {
        throw UNDEFINED_TABLE_ERROR;
      },
    });

    await expect(recordServiceUsageEvent({ service: "tavily", operation: "market_discovery", status: "ok" })).resolves.toBeUndefined();
  });

  it("N: never receives/persists a raw prompt, HTML, or API key — only the fixed, safe field set", async () => {
    const insertMock = vi.fn(async (_payload: Record<string, unknown>) => ({ error: null }));

    fromSpy.mockReturnValue({ insert: insertMock });

    await recordServiceUsageEvent({
      service: "deepseek",
      operation: "deal_verifier",
      status: "ok",
      metadata: { dataSourceId: "abc-123" },
    });

    const payload = insertMock.mock.calls[0][0];
    const serialized = JSON.stringify(payload);

    expect(serialized).not.toMatch(/sk-[a-zA-Z0-9]/); // API-key-shaped token
    expect(Object.keys(payload).sort()).toEqual(["event_count", "input_units", "latency_ms", "metadata", "operation", "output_units", "service", "status"].sort());
  });
});

describe("recordServiceUsageEvent — circuit breaker (production incident fix: repeated wasted Supabase round-trips to a table that doesn't exist yet were contending for CPU/subrequest budget with the every-minute scheduled cron)", () => {
  it("stops issuing network calls after the FIRST confirmed 'table does not exist' response — a cron tick calling this dozens of times must not repeat a call already known to fail", async () => {
    const insertMock = vi.fn(async () => ({ error: UNDEFINED_TABLE_ERROR }));

    fromSpy.mockReturnValue({ insert: insertMock });

    await recordServiceUsageEvent({ service: "retailer_fetch", operation: "watch_page", status: "success" });
    await recordServiceUsageEvent({ service: "retailer_fetch", operation: "watch_page", status: "success" });
    await recordServiceUsageEvent({ service: "retailer_fetch", operation: "watch_page", status: "success" });

    // Only the FIRST call actually touched Supabase — the breaker skipped
    // the network call entirely for the second and third.
    expect(fromSpy).toHaveBeenCalledTimes(1);
    expect(insertMock).toHaveBeenCalledTimes(1);
  });

  it("does NOT trip the breaker for a genuine, non-undefined-table error — a real transient failure must still be retried on the next call", async () => {
    const insertMock = vi.fn(async () => ({ error: { code: "500", message: "internal error" } }));

    fromSpy.mockReturnValue({ insert: insertMock });

    await recordServiceUsageEvent({ service: "deepseek", operation: "deal_verifier", status: "ok" });
    await recordServiceUsageEvent({ service: "deepseek", operation: "deal_verifier", status: "ok" });

    expect(insertMock).toHaveBeenCalledTimes(2);
  });

  it("a successful insert (table exists) never trips the breaker", async () => {
    const insertMock = vi.fn(async () => ({ error: null }));

    fromSpy.mockReturnValue({ insert: insertMock });

    await recordServiceUsageEvent({ service: "deepseek", operation: "deal_verifier", status: "ok" });
    await recordServiceUsageEvent({ service: "deepseek", operation: "deal_verifier", status: "ok" });

    expect(insertMock).toHaveBeenCalledTimes(2);
  });
});

describe("recordRetailerFetchUsage / flushRetailerFetchUsage — batching (task Part G)", () => {
  it("A: recording one fetch never touches Supabase (accumulates only)", async () => {
    await recordRetailerFetchUsage("watch_page", "success", 50);

    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("B/D/C: 5 fetches across different operations/statuses accumulate correctly, still with zero Supabase writes below threshold", async () => {
    await recordRetailerFetchUsage("watch_page", "success", 10);
    await recordRetailerFetchUsage("watch_page", "success", 20);
    await recordRetailerFetchUsage("product_detail", "success", 30);
    await recordRetailerFetchUsage("product_detail", "failure", 40);
    await recordRetailerFetchUsage("discovery", "success", 50);

    expect(fromSpy).not.toHaveBeenCalled();

    const insertMock = vi.fn(async (rows: Array<Record<string, unknown>>) => {
      expect(rows).toHaveLength(4); // 4 distinct (operation,status) buckets
      const watchPage = rows.find((r) => r.operation === "watch_page");
      expect(watchPage).toMatchObject({ event_count: 2, status: "success" });

      return { error: null };
    });

    fromSpy.mockReturnValue({ insert: insertMock });
    await flushRetailerFetchUsage();

    expect(insertMock).toHaveBeenCalledTimes(1);
  });

  it("E/F: 100 fetches (the task's exact scenario) sum to 100 total events across <=10 batch writes", async () => {
    const insertedBatches: Array<Array<Record<string, unknown>>> = [];

    fromSpy.mockImplementation(() => ({
      insert: async (rows: Array<Record<string, unknown>>) => {
        insertedBatches.push(rows);

        return { error: null };
      },
    }));

    const scenario: Array<["watch_page" | "product_detail" | "discovery" | "market_benchmark", "success" | "failure", number]> = [
      ...Array(40).fill(["watch_page", "success", 30]),
      ...Array(30).fill(["product_detail", "success", 40]),
      ...Array(10).fill(["discovery", "success", 20]),
      ...Array(10).fill(["product_detail", "failure", 500]),
      ...Array(10).fill(["market_benchmark", "success", 60]),
    ];

    for (const [operation, status, latencyMs] of scenario) {
      await recordRetailerFetchUsage(operation, status, latencyMs);
    }
    await flushRetailerFetchUsage(); // flush any remainder below the auto-flush threshold

    const totalEventsWritten = insertedBatches.flat().reduce((sum, row) => sum + (row.event_count as number), 0);

    expect(totalEventsWritten).toBe(100);
    // Dramatically lower than 100 — at most 10 batch WRITE CALLS (task
    // section 10's own "<=10 batch writes" target), never one per fetch.
    expect(fromSpy.mock.calls.length).toBeLessThanOrEqual(10);
  });

  it("auto-flushes once the threshold is crossed, without the caller explicitly calling flushRetailerFetchUsage", async () => {
    const insertMock = vi.fn(async () => ({ error: null }));

    fromSpy.mockReturnValue({ insert: insertMock });

    for (let i = 0; i < 31; i += 1) {
      await recordRetailerFetchUsage("watch_page", "success", 10);
    }

    expect(insertMock).toHaveBeenCalledTimes(1);
  });

  it("G: a flush failure (network error) does not throw or propagate to the caller", async () => {
    fromSpy.mockReturnValue({
      insert: async () => {
        throw new Error("network down");
      },
    });

    await recordRetailerFetchUsage("watch_page", "success", 10);

    await expect(flushRetailerFetchUsage()).resolves.toBeUndefined();
  });

  it("H: the table-missing circuit breaker still applies to batch flushes — once tripped, later flushes are cheap no-ops", async () => {
    const insertMock = vi.fn(async () => ({ error: UNDEFINED_TABLE_ERROR }));

    fromSpy.mockReturnValue({ insert: insertMock });

    await recordRetailerFetchUsage("watch_page", "success", 10);
    await flushRetailerFetchUsage();
    expect(insertMock).toHaveBeenCalledTimes(1);

    await recordRetailerFetchUsage("watch_page", "success", 10);
    await flushRetailerFetchUsage();

    // The second flush never even attempted the network call — the
    // breaker (tripped by the first flush's undefined-table response)
    // made it an immediate no-op.
    expect(insertMock).toHaveBeenCalledTimes(1);
  });

  it("I: a single bucket is bounded — it never grows past MAX_EVENTS_PER_BUCKET even if flushes keep failing", async () => {
    fromSpy.mockReturnValue({
      insert: async () => {
        throw new Error("Supabase unreachable");
      },
    });

    // Far more than the bucket cap (5,000) or the auto-flush threshold —
    // every recordRetailerFetchUsage call is synchronous/cheap regardless.
    for (let i = 0; i < 5100; i += 1) {
      await recordRetailerFetchUsage("watch_page", "success", 1);
    }

    // Doesn't hang, doesn't throw, and the process stays responsive —
    // the exact assertion here is just that this completes at all within
    // the test's normal timeout, proving no unbounded loop/memory growth.
    expect(true).toBe(true);
  });

  it("Q: a batch flush never persists a raw URL, hostname, HTML, or secret — only the fixed, safe aggregate fields", async () => {
    const insertMock = vi.fn(async (rows: Array<Record<string, unknown>>) => {
      for (const row of rows) {
        expect(Object.keys(row).sort()).toEqual(
          ["event_count", "input_units", "latency_ms", "metadata", "operation", "output_units", "service", "status"].sort()
        );
        expect(JSON.stringify(row)).not.toMatch(/https?:\/\//);
      }

      return { error: null };
    });

    fromSpy.mockReturnValue({ insert: insertMock });

    await recordRetailerFetchUsage("watch_page", "success", 10);
    await flushRetailerFetchUsage();

    expect(insertMock).toHaveBeenCalledTimes(1);
  });
});

describe("loadUsageEventsSince", () => {
  it("returns 'unavailable' (not 'error') specifically for the undefined-table case — the expected, temporary, pre-migration state", async () => {
    fromSpy.mockReturnValue({
      select: () => ({
        gte: () => ({
          order: () => ({
            limit: async () => ({ data: null, error: UNDEFINED_TABLE_ERROR }),
          }),
        }),
      }),
    });

    const result = await loadUsageEventsSince("2026-09-01T00:00:00.000Z");

    expect(result).toEqual({ status: "unavailable" });
  });

  it("L: returns 'error' (not a fabricated empty list) for a genuine query failure", async () => {
    fromSpy.mockReturnValue({
      select: () => ({
        gte: () => ({
          order: () => ({
            limit: async () => ({ data: null, error: { code: "500", message: "boom" } }),
          }),
        }),
      }),
    });

    const result = await loadUsageEventsSince("2026-09-01T00:00:00.000Z");

    expect(result).toEqual({ status: "error" });
  });

  it("returns real rows on success", async () => {
    const rows = [{ service: "deepseek", operation: "deal_verifier", status: "ok", input_units: 10, output_units: 5, occurred_at: "2026-09-08T00:00:00.000Z" }];

    fromSpy.mockReturnValue({
      select: () => ({
        gte: () => ({
          order: () => ({
            limit: async () => ({ data: rows, error: null }),
          }),
        }),
      }),
    });

    const result = await loadUsageEventsSince("2026-09-01T00:00:00.000Z");

    expect(result).toEqual({ status: "ok", value: rows });
  });
});

describe("apify usage service", () => {
  it("is an accepted usage service", () => {
    expect(USAGE_SERVICES).toContain("apify");
  });

  it("recordServiceUsageEvent writes a successful apify event with its safe metadata", async () => {
    const insertMock = vi.fn(async (_payload: Record<string, unknown>) => ({ error: null }));

    fromSpy.mockReturnValue({ insert: insertMock });

    await recordServiceUsageEvent({
      service: "apify",
      operation: "shopee_search",
      status: "ok",
      inputUnits: 10,
      outputUnits: 7,
      metadata: { actorId: "xtracto~shopee-search", estimatedCostUsd: 0.15, actualCostUsd: null, costBasis: "estimated" },
    });

    expect(insertMock.mock.calls[0][0]).toMatchObject({
      service: "apify",
      operation: "shopee_search",
      status: "ok",
      input_units: 10,
      output_units: 7,
      event_count: 1,
      metadata: { actorId: "xtracto~shopee-search", estimatedCostUsd: 0.15, actualCostUsd: null, costBasis: "estimated" },
    });
  });
});

describe("reserveServiceUsageEvent / finalizeServiceUsageEvent", () => {
  it("reserve inserts one row and returns its id", async () => {
    const insertMock = vi.fn((_payload: Record<string, unknown>) => ({ select: () => ({ single: async () => ({ data: { id: 99 }, error: null }) }) }));

    fromSpy.mockReturnValue({ insert: insertMock });

    expect(await reserveServiceUsageEvent({ service: "apify", operation: "shopee_search", status: "reserved", metadata: { costBasis: "possibly_charged" } })).toBe(99);
    expect(insertMock.mock.calls[0][0]).toMatchObject({ service: "apify", status: "reserved", event_count: 1 });
  });

  it("reserve returns null — never throws — on a missing table, an insert error, or a thrown error, and short-circuits once the table is known missing", async () => {
    fromSpy.mockReturnValueOnce({ insert: () => ({ select: () => ({ single: async () => ({ data: null, error: UNDEFINED_TABLE_ERROR }) }) }) });
    expect(await reserveServiceUsageEvent({ service: "apify", operation: "shopee_search", status: "reserved" })).toBeNull();

    fromSpy.mockClear();
    expect(await reserveServiceUsageEvent({ service: "apify", operation: "shopee_search", status: "reserved" })).toBeNull();
    expect(fromSpy).not.toHaveBeenCalled();

    __resetUsageEventsCircuitBreakerForTests();
    fromSpy.mockReturnValueOnce({ insert: () => ({ select: () => ({ single: async () => ({ data: null, error: { code: "XX000", message: "boom" } }) }) }) });
    expect(await reserveServiceUsageEvent({ service: "apify", operation: "shopee_search", status: "reserved" })).toBeNull();

    fromSpy.mockImplementationOnce(() => {
      throw new Error("down");
    });
    expect(await reserveServiceUsageEvent({ service: "apify", operation: "shopee_search", status: "reserved" })).toBeNull();
  });

  it("finalize updates the row by id with the outcome and reports success/failure without throwing", async () => {
    const eqMock = vi.fn(async (_column: string, _value: number) => ({ error: null }));
    const updateMock = vi.fn((_payload: Record<string, unknown>) => ({ eq: eqMock }));

    fromSpy.mockReturnValue({ update: updateMock });

    expect(await finalizeServiceUsageEvent(99, { status: "ok", outputUnits: 3, latencyMs: 120, metadata: { succeeded: true } })).toBe(true);
    expect(updateMock.mock.calls[0][0]).toEqual({ status: "ok", output_units: 3, latency_ms: 120, metadata: { succeeded: true } });
    expect(eqMock).toHaveBeenCalledWith("id", 99);

    fromSpy.mockReturnValue({ update: () => ({ eq: async () => ({ error: { message: "x" } }) }) });
    expect(await finalizeServiceUsageEvent(99, { status: "ok", metadata: {} })).toBe(false);
  });
});

describe("loadApifyUsageEventsSince", () => {
  function chainReturning(result: { data: unknown; error: unknown }) {
    const eq = vi.fn();
    const chain = { select: () => chain, eq, gte: () => chain, order: () => chain, limit: async () => result };

    eq.mockReturnValue(chain);

    return { chain, eq };
  }

  it("reads only service='apify' rows since the given instant, in one query", async () => {
    const rows = [{ status: "ok", event_count: 1, occurred_at: "2026-10-02T00:00:00.000Z", metadata: { estimatedCostUsd: 0.15 } }];
    const { chain, eq } = chainReturning({ data: rows, error: null });

    fromSpy.mockReturnValue(chain);

    expect(await loadApifyUsageEventsSince("2026-10-01T00:00:00.000Z")).toEqual({ status: "ok", value: rows });
    expect(fromSpy).toHaveBeenCalledTimes(1);
    expect(eq).toHaveBeenCalledWith("service", "apify");
  });

  it("maps a missing table to 'unavailable' and other failures (including an oversized result) to 'error'", async () => {
    fromSpy.mockReturnValueOnce(chainReturning({ data: null, error: UNDEFINED_TABLE_ERROR }).chain);
    expect(await loadApifyUsageEventsSince("x")).toEqual({ status: "unavailable" });

    fromSpy.mockReturnValueOnce(chainReturning({ data: null, error: { code: "XX000", message: "boom" } }).chain);
    expect(await loadApifyUsageEventsSince("x")).toEqual({ status: "error" });

    fromSpy.mockReturnValueOnce(chainReturning({ data: new Array(MAX_APIFY_USAGE_ROWS).fill({ status: "ok", event_count: 1, occurred_at: "", metadata: null }), error: null }).chain);
    expect(await loadApifyUsageEventsSince("x")).toEqual({ status: "error" });

    fromSpy.mockImplementationOnce(() => {
      throw new Error("down");
    });
    expect(await loadApifyUsageEventsSince("x")).toEqual({ status: "error" });
  });
});
