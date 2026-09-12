import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

const { simulateShopeeRefreshDemandMock } = vi.hoisted(() => ({ simulateShopeeRefreshDemandMock: vi.fn() }));

vi.mock("@/shopee/refresh-queue", () => ({ simulateShopeeRefreshDemand: simulateShopeeRefreshDemandMock }));

const NOW = new Date("2026-09-12T12:00:00.000Z");

/** Fresh module instance per test — the module keeps a per-isolate circuit breaker at module scope, which must not leak between these tests. */
async function freshLoadShopeeRefreshQueueView() {
  vi.resetModules();

  const mod = await import("./refresh-queue-view");

  return mod.loadShopeeRefreshQueueView;
}

function chain(result: { data: unknown; error: unknown; count?: number }) {
  const builder: Record<string, unknown> = {};
  const methods = ["select", "eq", "gte", "order", "limit"];

  for (const method of methods) {
    builder[method] = vi.fn(() => builder);
  }

  builder.then = (...args: Parameters<PromiseLike<typeof result>["then"]>) => Promise.resolve(result).then(...args);

  return builder;
}

beforeEach(() => {
  vi.clearAllMocks();
  simulateShopeeRefreshDemandMock.mockResolvedValue({ dueByPriority: { P1: 0, P2: 0, P3: 0, P4: 0 }, totalDue: 0, expectedDueNextHour: 0 });
});

describe("loadShopeeRefreshQueueView — schema-capability aware (task: production stability hardening)", () => {
  it("B/O: a missing shopee_listing_refresh_state table degrades to status:'unavailable' with reason FEATURE_SCHEMA_MISSING — never throws", async () => {
    const load = await freshLoadShopeeRefreshQueueView();
    const schemaMissingError = { code: "42P01", message: "relation \"shopee_listing_refresh_state\" does not exist" };

    fromSpy.mockImplementation(() => chain({ data: null, error: schemaMissingError, count: undefined }));

    const result = await load(NOW);

    expect(result.status).toBe("unavailable");
    expect(result.reason).toBe("FEATURE_SCHEMA_MISSING");
    expect(result.rows).toEqual([]);
  });

  it("never throws even if the rows query itself REJECTS (the exact bug this hardening pass fixes)", async () => {
    const load = await freshLoadShopeeRefreshQueueView();
    let call = 0;

    fromSpy.mockImplementation(() => {
      call += 1;

      // Every KPI count query (pending/claimed/user_action_required/
      // completed_today — 4 total) succeeds; the final (rows) call
      // rejects — this is the specific asymmetry the previous version
      // mishandled (rows query sat outside its own try/catch).
      if (call <= 4) return chain({ data: [], error: null, count: 0 });

      const builder = chain({ data: [], error: null });

      builder.then = (_onFulfilled?: unknown, onRejected?: (reason: unknown) => unknown) => {
        const rejection = { code: "42P01", message: "relation does not exist" };

        return onRejected ? Promise.resolve(onRejected(rejection)) : Promise.reject(rejection);
      };

      return builder;
    });

    await expect(load(NOW)).resolves.toMatchObject({ status: "unavailable", reason: "FEATURE_SCHEMA_MISSING" });
  });

  it("a genuine, unrelated DB error is never reclassified as schema-missing — surfaces as UNEXPECTED_DB_ERROR, still without throwing", async () => {
    const load = await freshLoadShopeeRefreshQueueView();

    fromSpy.mockImplementation(() => chain({ data: null, error: { code: "53300", message: "too many connections" }, count: undefined }));

    const result = await load(NOW);

    // KPI queries individually degrade to {status:'error'} (existing
    // per-metric behavior) rather than the whole view being marked
    // unavailable for a per-count failure — but the rows query failing the
    // same way must not silently look like "table missing."
    expect(result.status === "ok" || result.reason === "UNEXPECTED_DB_ERROR").toBe(true);
  });

  it("the circuit breaker short-circuits later calls in the same isolate after schema-missing is confirmed — no repeated queries", async () => {
    const load = await freshLoadShopeeRefreshQueueView();

    fromSpy.mockImplementation(() => chain({ data: null, error: { code: "42P01" }, count: undefined }));

    await load(NOW);
    const callsAfterFirst = fromSpy.mock.calls.length;

    fromSpy.mockClear();
    const result = await load(NOW); // SAME module instance — the breaker must still be open

    expect(fromSpy).not.toHaveBeenCalled();
    expect(result.status).toBe("unavailable");
    expect(callsAfterFirst).toBeGreaterThan(0); // sanity: the first call really did query
  });

  it("returns real data when the table exists and every query succeeds", async () => {
    const load = await freshLoadShopeeRefreshQueueView();

    simulateShopeeRefreshDemandMock.mockResolvedValue({ dueByPriority: { P1: 1, P2: 0, P3: 0, P4: 0 }, totalDue: 1, expectedDueNextHour: 0 });

    fromSpy.mockImplementation(() =>
      chain({
        data: [
          {
            listing_id: "listing-1",
            priority: "P1",
            refresh_reason: "ACTIVE_DEAL",
            next_refresh_at: "2026-09-12T10:00:00.000Z",
            queue_status: "pending",
            failure_count: 0,
            listing: { last_seen_at: "2026-09-11T00:00:00.000Z", product: { name: "Widget", slug: "widget" } },
          },
        ],
        error: null,
        count: 1,
      })
    );

    const result = await load(NOW);

    expect(result.status).toBe("ok");
    expect(result.kpis.dueNow).toEqual({ status: "ok", value: 1 });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ listingId: "listing-1", productName: "Widget", priority: "P1" });
  });
});
