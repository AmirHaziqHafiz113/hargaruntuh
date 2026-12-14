/**
 * Migration 0029 (shopee_listing_refresh_state) is OPTIONAL. A missing table must cost one probe request, no scan, no
 * write and no error log; a present table keeps the full behaviour. Own file: the schema circuit breaker is module state.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

function chain(result: { data: unknown; error: unknown }) {
  const builder: Record<string, unknown> = {};

  for (const method of ["select", "eq", "neq", "in", "gte", "lt", "lte", "order", "limit", "update", "upsert", "insert"]) {
    builder[method] = vi.fn(() => builder);
  }

  builder.maybeSingle = vi.fn(async () => result);
  builder.then = (...args: Parameters<PromiseLike<typeof result>["then"]>) => Promise.resolve(result).then(...args);

  return builder;
}

const NOW = new Date("2026-09-12T12:00:00.000Z");
const MISSING = { code: "PGRST205", message: "Could not find the table 'public.shopee_listing_refresh_state' in the schema cache" };

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
});

describe("enqueueDueShopeeRefreshes — optional migration 0029", () => {
  it("table missing: exactly ONE probe request, no listings/deals/clicks scan, no write, no error log", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const tables: string[] = [];

    fromSpy.mockImplementation((table: string) => {
      tables.push(table);

      return chain({ data: null, error: table === "shopee_listing_refresh_state" ? MISSING : null });
    });

    const { enqueueDueShopeeRefreshes } = await import("./refresh-queue");

    expect(await enqueueDueShopeeRefreshes(NOW)).toEqual({ status: "schema_missing", dueCount: 0, enqueuedCount: 0, newRowsCreated: 0, escalatedCount: 0 });
    expect(tables).toEqual(["shopee_listing_refresh_state"]);
    expect(errorLog).not.toHaveBeenCalled();

    // The same isolate then short-circuits with zero further requests.
    await enqueueDueShopeeRefreshes(NOW);
    expect(tables).toHaveLength(1);
  });

  it("no write is ever attempted against the missing table", async () => {
    const builders: Array<Record<string, ReturnType<typeof vi.fn>>> = [];

    fromSpy.mockImplementation(() => {
      const b = chain({ data: null, error: MISSING }) as Record<string, ReturnType<typeof vi.fn>>;

      builders.push(b);

      return b;
    });

    const { enqueueDueShopeeRefreshes } = await import("./refresh-queue");

    await enqueueDueShopeeRefreshes(NOW);

    for (const b of builders) {
      expect(b.upsert).not.toHaveBeenCalled();
      expect(b.update).not.toHaveBeenCalled();
      expect(b.insert).not.toHaveBeenCalled();
    }
  });

  it("table present: the probe passes and the normal pass runs (marketplace + listings are read)", async () => {
    const tables: string[] = [];

    fromSpy.mockImplementation((table: string) => {
      tables.push(table);

      return table === "marketplaces" ? chain({ data: { id: "m1" }, error: null }) : chain({ data: [], error: null });
    });

    const { enqueueDueShopeeRefreshes } = await import("./refresh-queue");

    expect(await enqueueDueShopeeRefreshes(NOW)).toEqual({ status: "ok", dueCount: 0, enqueuedCount: 0, newRowsCreated: 0, escalatedCount: 0 });
    expect(tables.slice(0, 3)).toEqual(["shopee_listing_refresh_state", "marketplaces", "listings"]);
  });

  it("an unrelated DB error on the probe does not mask the feature as 'unavailable'", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    fromSpy.mockImplementation((table: string) => (table === "shopee_listing_refresh_state" ? chain({ data: null, error: { code: "XX000", message: "boom" } }) : chain({ data: [], error: null })));

    const { enqueueDueShopeeRefreshes, getShopeeRefreshQueueCapabilityStatus } = await import("./refresh-queue");

    expect((await enqueueDueShopeeRefreshes(NOW)).status).not.toBe("schema_missing");
    expect(getShopeeRefreshQueueCapabilityStatus()).toBe("ok");
  });
});
