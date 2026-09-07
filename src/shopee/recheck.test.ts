import { beforeEach, describe, expect, it, vi } from "vitest";

const { touchShopeeDealVerifiedAt, runShopeeDealPipeline, loadMarketplaceIds, fromSpy } = vi.hoisted(() => ({
  touchShopeeDealVerifiedAt: vi.fn(),
  runShopeeDealPipeline: vi.fn(),
  loadMarketplaceIds: vi.fn(),
  fromSpy: vi.fn(),
}));

vi.mock("./deal-write", () => ({ touchShopeeDealVerifiedAt }));
vi.mock("./analyze", () => ({
  resolveShopeeManualFacts: vi.fn(),
  runShopeeDealPipeline,
}));
vi.mock("@/ingestion/repository", () => ({ loadMarketplaceIds }));
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import {
  classifyShopeeDealFreshness,
  listDueActiveShopeeDeals,
  MAX_RECHECKS_PER_ALARM,
  RECHECK_DUE_AFTER_MS,
  RECHECK_OVERDUE_AFTER_MS,
  recheckShopeeDeal,
  summarizeShopeeDealFreshness,
} from "./recheck";
import type { ShopeeManualFactsWithPrice } from "./types";

const SHOPEE_MARKETPLACE_ID = "11111111-1111-1111-1111-111111111111";
const NOW = new Date("2026-02-01T12:00:00.000Z");

function chain(finalResult: { data?: unknown; error: unknown }) {
  const builder: Record<string, unknown> = {};
  const methods = ["select", "eq", "lt", "order", "limit"];

  for (const method of methods) {
    builder[method] = vi.fn(() => builder);
  }

  builder.then = (...args: Parameters<PromiseLike<typeof finalResult>["then"]>) =>
    Promise.resolve(finalResult).then(...args);

  return builder;
}

function facts(overrides: Partial<ShopeeManualFactsWithPrice> = {}): ShopeeManualFactsWithPrice {
  return {
    marketplace: "shopee",
    itemId: "456",
    shopId: "123",
    title: "Razer Barracuda X",
    canonicalUrl: "https://shopee.com.my/product/123/456",
    affiliateUrl: "https://s.shopee.com.my/abc123",
    imageUrl: null,
    currentPrice: 274.88,
    priceQualifier: "NORMAL",
    referencePrice: 519,
    currency: "MYR",
    availability: "in_stock",
    shopName: "Razer Official",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  loadMarketplaceIds.mockResolvedValue(new Map([["shopee", SHOPEE_MARKETPLACE_ID]]));
});

describe("classifyShopeeDealFreshness", () => {
  it("FRESH just under the due threshold", () => {
    const lastEvaluatedAt = new Date(NOW.getTime() - (RECHECK_DUE_AFTER_MS - 1000)).toISOString();

    expect(classifyShopeeDealFreshness(lastEvaluatedAt, NOW)).toBe("FRESH");
  });

  it("R: DUE at exactly the due threshold — not yet due one second earlier", () => {
    const notYetDue = new Date(NOW.getTime() - (RECHECK_DUE_AFTER_MS - 1000)).toISOString();
    const due = new Date(NOW.getTime() - RECHECK_DUE_AFTER_MS).toISOString();

    expect(classifyShopeeDealFreshness(notYetDue, NOW)).toBe("FRESH");
    expect(classifyShopeeDealFreshness(due, NOW)).toBe("DUE");
  });

  it("OVERDUE at the overdue threshold", () => {
    const overdue = new Date(NOW.getTime() - RECHECK_OVERDUE_AFTER_MS).toISOString();

    expect(classifyShopeeDealFreshness(overdue, NOW)).toBe("OVERDUE");
  });
});

describe("listDueActiveShopeeDeals", () => {
  it("S: returns due active Shopee deals mapped to the queue-ready shape", async () => {
    const row = {
      id: "deal-1",
      last_evaluated_at: "2026-02-01T08:00:00.000Z",
      listing: {
        id: "listing-1",
        affiliate_url: "https://s.shopee.com.my/abc123",
        current_price: 274.88,
        marketplace_id: SHOPEE_MARKETPLACE_ID,
      },
    };
    fromSpy.mockReturnValue(chain({ data: [row], error: null }));

    const result = await listDueActiveShopeeDeals(NOW, 5);

    expect(result).toEqual([
      {
        dealId: "deal-1",
        listingId: "listing-1",
        affiliateUrl: "https://s.shopee.com.my/abc123",
        currentPrice: 274.88,
        lastEvaluatedAt: "2026-02-01T08:00:00.000Z",
      },
    ]);
  });

  it("T: passes MAX_RECHECKS_PER_ALARM as the query limit by default", async () => {
    const builder = chain({ data: [], error: null });

    fromSpy.mockReturnValue(builder);

    await listDueActiveShopeeDeals(NOW);

    expect(builder.limit).toHaveBeenCalledWith(MAX_RECHECKS_PER_ALARM);
  });

  it("orders most-overdue (oldest last_evaluated_at) first", async () => {
    const builder = chain({ data: [], error: null });

    fromSpy.mockReturnValue(builder);

    await listDueActiveShopeeDeals(NOW);

    expect(builder.order).toHaveBeenCalledWith("last_evaluated_at", { ascending: true });
  });

  it("filters to active, manual, Shopee-marketplace listings only", async () => {
    const builder = chain({ data: [], error: null });

    fromSpy.mockReturnValue(builder);

    await listDueActiveShopeeDeals(NOW);

    expect(builder.eq).toHaveBeenCalledWith("status", "active");
    expect(builder.eq).toHaveBeenCalledWith("management_source", "manual");
    expect(builder.eq).toHaveBeenCalledWith("listing.marketplace_id", SHOPEE_MARKETPLACE_ID);
  });

  it("skips a row whose listing has no affiliate_url (defensive)", async () => {
    const row = {
      id: "deal-1",
      last_evaluated_at: "2026-02-01T08:00:00.000Z",
      listing: { id: "listing-1", affiliate_url: null, current_price: 100, marketplace_id: SHOPEE_MARKETPLACE_ID },
    };
    fromSpy.mockReturnValue(chain({ data: [row], error: null }));

    const result = await listDueActiveShopeeDeals(NOW);

    expect(result).toEqual([]);
  });

  it("returns empty when the Shopee marketplace isn't configured", async () => {
    loadMarketplaceIds.mockResolvedValue(new Map());

    const result = await listDueActiveShopeeDeals(NOW);

    expect(result).toEqual([]);
    expect(fromSpy).not.toHaveBeenCalled();
  });
});

describe("recheckShopeeDeal", () => {
  const deal = { dealId: "deal-1", currentPrice: 274.88 };

  it("U: unchanged price and in-stock -> touches freshness only, never invokes the full pipeline", async () => {
    const outcome = await recheckShopeeDeal(deal, { status: "ok", facts: facts({ currentPrice: 274.88, availability: "in_stock" }) });

    expect(outcome).toEqual({ outcome: "UNCHANGED" });
    expect(touchShopeeDealVerifiedAt).toHaveBeenCalledWith("deal-1");
    expect(runShopeeDealPipeline).not.toHaveBeenCalled();
  });

  it("V: changed price -> runs the existing full pipeline, never just touches freshness", async () => {
    runShopeeDealPipeline.mockResolvedValue({ status: "WATCH" });

    const outcome = await recheckShopeeDeal(deal, { status: "ok", facts: facts({ currentPrice: 329, availability: "in_stock" }) });

    expect(runShopeeDealPipeline).toHaveBeenCalledWith(expect.objectContaining({ currentPrice: 329 }), {});
    expect(touchShopeeDealVerifiedAt).not.toHaveBeenCalled();
    expect(outcome).toEqual({ outcome: "REANALYZED", result: { status: "WATCH" } });
  });

  it("W: out of stock (even at the same price) -> routes to the full pipeline, never just touches freshness", async () => {
    runShopeeDealPipeline.mockResolvedValue({ status: "NOT_A_DEAL", reason: "UNAVAILABLE" });

    const outcome = await recheckShopeeDeal(deal, { status: "ok", facts: facts({ currentPrice: 274.88, availability: "out_of_stock" }) });

    expect(runShopeeDealPipeline).toHaveBeenCalled();
    expect(touchShopeeDealVerifiedAt).not.toHaveBeenCalled();
    expect(outcome).toEqual({ outcome: "REANALYZED", result: { status: "NOT_A_DEAL", reason: "UNAVAILABLE" } });
  });

  it("reports UNRESOLVED and touches nothing when fresh facts could not be obtained at all", async () => {
    const unresolved = { status: "RESOLUTION_FAILED" as const, reason: "Shopee did not respond." };

    const outcome = await recheckShopeeDeal(deal, unresolved);

    expect(outcome).toEqual({ outcome: "UNRESOLVED", resolved: unresolved });
    expect(touchShopeeDealVerifiedAt).not.toHaveBeenCalled();
    expect(runShopeeDealPipeline).not.toHaveBeenCalled();
  });
});

describe("summarizeShopeeDealFreshness", () => {
  function row(id: string, lastEvaluatedAt: string, title = "Razer Barracuda X") {
    return {
      id,
      last_evaluated_at: lastEvaluatedAt,
      listing: {
        id: `listing-${id}`,
        title,
        affiliate_url: "https://s.shopee.com.my/abc",
        current_price: 274.88,
        marketplace_id: SHOPEE_MARKETPLACE_ID,
      },
    };
  }

  it("buckets active Shopee deals into Fresh/Due/Overdue and reports both counts and rows", async () => {
    const rows = [
      row("fresh-1", new Date(NOW.getTime() - 1000).toISOString()),
      row("due-1", new Date(NOW.getTime() - RECHECK_DUE_AFTER_MS).toISOString()),
      row("overdue-1", new Date(NOW.getTime() - RECHECK_OVERDUE_AFTER_MS).toISOString()),
    ];
    fromSpy.mockReturnValue(chain({ data: rows, error: null }));

    const summary = await summarizeShopeeDealFreshness(NOW);

    expect(summary.fresh).toBe(1);
    expect(summary.due).toBe(1);
    expect(summary.overdue).toBe(1);
    expect(summary.deals).toHaveLength(3);
    expect(summary.deals.find((d) => d.dealId === "fresh-1")?.freshness).toBe("FRESH");
    expect(summary.deals.find((d) => d.dealId === "due-1")?.freshness).toBe("DUE");
    expect(summary.deals.find((d) => d.dealId === "overdue-1")?.freshness).toBe("OVERDUE");
  });

  it("does not cap results the way listDueActiveShopeeDeals does (no .limit() call)", async () => {
    const builder = chain({ data: [], error: null });

    fromSpy.mockReturnValue(builder);

    await summarizeShopeeDealFreshness(NOW);

    expect(builder.limit).not.toHaveBeenCalled();
  });
});
