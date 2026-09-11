import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { getAdminFreshnessListingsPage } from "./freshness-queries";
import type { AdminFreshnessFilters } from "./freshness-types";

const NOW = new Date("2026-09-08T12:00:00.000Z");

function baseFilters(overrides: Partial<AdminFreshnessFilters> = {}): AdminFreshnessFilters {
  return { status: "all", query: "", page: 1, pageSize: 50, ...overrides };
}

function listingsChain(rows: unknown[], count: number) {
  const chain: Record<string, unknown> = {
    eq: vi.fn(() => chain),
    neq: vi.fn(() => chain),
    gte: vi.fn(() => chain),
    lt: vi.fn(() => chain),
    is: vi.fn(() => chain),
    not: vi.fn(() => chain),
    order: vi.fn(() => chain),
    range: vi.fn(async () => ({ data: rows, error: null, count })),
  };

  return { select: vi.fn(() => chain) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getAdminFreshnessListingsPage (task section 16: query efficiency)", () => {
  it("O: fetches the whole page with ONE query call — never one query per listing", async () => {
    const rows = [
      {
        id: "l1",
        current_price: 100,
        currency: "MYR",
        last_seen_at: "2026-09-08T00:00:00.000Z",
        is_active: true,
        product: { id: "p1", name: "Product A", slug: "product-a" },
        marketplace: { name: "Shopee", slug: "shopee" },
      },
      {
        id: "l2",
        current_price: 200,
        currency: "MYR",
        last_seen_at: null,
        is_active: true,
        product: { id: "p2", name: "Product B", slug: "product-b" },
        marketplace: { name: "SenHeng", slug: "senheng" },
      },
    ];

    fromSpy.mockReturnValue(listingsChain(rows, 2));

    const result = await getAdminFreshnessListingsPage(baseFilters(), NOW);

    expect(fromSpy).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("ok");

    if (result.status === "ok") {
      expect(result.rows).toHaveLength(2);
      expect(result.total).toBe(2);
    }
  });

  it("orders by last_seen_at ascending, nulls first — worst freshness first", async () => {
    const chain = listingsChain([], 0);

    fromSpy.mockReturnValue(chain);

    await getAdminFreshnessListingsPage(baseFilters(), NOW);

    const selectResult = (chain.select as ReturnType<typeof vi.fn>).mock.results[0].value;

    expect(selectResult.order).toHaveBeenCalledWith("last_seen_at", { ascending: true, nullsFirst: true });
  });

  it("maps a never-checked listing to NEVER_CHECKED and a fresh Shopee listing to FRESH", async () => {
    const rows = [
      {
        id: "l1",
        current_price: 100,
        currency: "MYR",
        last_seen_at: null,
        is_active: true,
        product: { id: "p1", name: "Product A", slug: "product-a" },
        marketplace: { name: "Shopee", slug: "shopee" },
      },
      {
        id: "l2",
        current_price: 200,
        currency: "MYR",
        last_seen_at: NOW.toISOString(),
        is_active: true,
        product: { id: "p2", name: "Product B", slug: "product-b" },
        marketplace: { name: "Shopee", slug: "shopee" },
      },
    ];

    fromSpy.mockReturnValue(listingsChain(rows, 2));

    const result = await getAdminFreshnessListingsPage(baseFilters(), NOW);

    if (result.status === "ok") {
      expect(result.rows[0].status).toBe("NEVER_CHECKED");
      expect(result.rows[1].status).toBe("FRESH");
      expect(result.rows[0].refreshMethod).toBe("Shopee Browser Capture");
    }
  });
});
