import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { __resetUsageEventsCircuitBreakerForTests, loadUsageEventsSince, recordServiceUsageEvent } from "./usage-events";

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
    expect(Object.keys(payload).sort()).toEqual(["input_units", "latency_ms", "metadata", "operation", "output_units", "service", "status"].sort());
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
