import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { revalidateSocialDeskCandidate } from "./revalidate";

const NOW = new Date("2026-09-13T10:00:00.000Z");

function chain(result: { data: unknown; error: unknown; count?: number }) {
  const builder: Record<string, unknown> = {};
  const methods = ["select", "eq", "limit", "maybeSingle"];

  for (const method of methods) {
    if (method === "maybeSingle") {
      builder[method] = vi.fn(async () => result);
      continue;
    }

    builder[method] = vi.fn(() => builder);
  }

  builder.then = (...args: Parameters<PromiseLike<typeof result>["then"]>) => Promise.resolve(result).then(...args);

  return builder;
}

interface Fixture {
  socialPosts?: { data: unknown; error?: unknown };
  deal?: { data: unknown; error?: unknown };
  product?: { data: unknown; error?: unknown };
  listing?: { data: unknown; error?: unknown };
  activeListingCount?: number;
}

function mockTables(fixture: Fixture) {
  let listingCallIndex = 0;

  fromSpy.mockImplementation((table: string) => {
    if (table === "social_posts") {
      return chain({ data: fixture.socialPosts?.data ?? [{ deal_id: "deal-1", product_id: "product-1", destination_url: "https://cheapskit.com/products/widget" }], error: fixture.socialPosts?.error ?? null });
    }

    if (table === "deals") {
      return chain({
        data: fixture.deal?.data ?? {
          status: "active",
          starts_at: "2026-09-01T00:00:00.000Z",
          expires_at: null,
          current_price: 100,
          reference_price: 150,
          savings_amount: 50,
          discount_percent: 33,
          listing_id: "listing-1",
        },
        error: fixture.deal?.error ?? null,
      });
    }

    if (table === "products") {
      return chain({ data: fixture.product?.data ?? { status: "active" }, error: fixture.product?.error ?? null });
    }

    if (table === "listings") {
      listingCallIndex += 1;

      // First .from("listings") call = the single-listing lookup by id; second = the active-listing COUNT query.
      if (listingCallIndex === 1) {
        return chain({
          data: fixture.listing?.data ?? {
            is_active: true,
            last_seen_at: "2026-09-13T09:30:00.000Z",
            marketplace_id: "mp-1",
            marketplace: { name: "SenHeng", slug: "senheng" },
          },
          error: fixture.listing?.error ?? null,
        });
      }

      return chain({ data: null, error: null, count: fixture.activeListingCount ?? 1 });
    }

    return chain({ data: null, error: null });
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("revalidateSocialDeskCandidate (task: Final Social Desk Pre-Launch Hardening)", () => {
  it("A: a valid, fresh deal revalidates ok with posting allowed", async () => {
    mockTables({});

    const result = await revalidateSocialDeskCandidate("campaign-1", NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.postingBlocked).toBe(false);
      expect(result.deal.currentPrice).toBe(100);
      expect(result.deal.freshnessStatus).toBe("FRESH");
    }
  });

  it("B: a deal expired since carousel load blocks posting with 'Deal no longer recommended'", async () => {
    mockTables({ deal: { data: { status: "expired", starts_at: "2026-09-01T00:00:00.000Z", expires_at: "2026-09-10T00:00:00.000Z", current_price: 100, reference_price: 150, savings_amount: 50, discount_percent: 33, listing_id: "listing-1" } } });

    const result = await revalidateSocialDeskCandidate("campaign-1", NOW);

    expect(result).toEqual({ status: "invalid", reason: "Deal no longer recommended" });
  });

  it("C: a listing that went inactive since carousel load is invalid", async () => {
    mockTables({ listing: { data: { is_active: false, last_seen_at: "2026-09-13T09:30:00.000Z", marketplace_id: "mp-1", marketplace: { name: "SenHeng", slug: "senheng" } } } });

    const result = await revalidateSocialDeskCandidate("campaign-1", NOW);

    expect(result).toEqual({ status: "invalid", reason: "Deal no longer recommended" });
  });

  it("a product hidden/archived since carousel load is invalid", async () => {
    mockTables({ product: { data: { status: "hidden" } } });

    const result = await revalidateSocialDeskCandidate("campaign-1", NOW);

    expect(result.status).toBe("invalid");
  });

  it("M: a product with no remaining active listing at all is invalid (nothing to send staff to)", async () => {
    mockTables({ activeListingCount: 0 });

    const result = await revalidateSocialDeskCandidate("campaign-1", NOW);

    expect(result.status).toBe("invalid");
  });

  it("D: a Shopee listing requiring manual refresh blocks posting with the exact expected message", async () => {
    mockTables({
      listing: {
        data: { is_active: true, last_seen_at: "2026-09-10T00:00:00.000Z", marketplace_id: "mp-shopee", marketplace: { name: "Shopee", slug: "shopee" } }, // 3 days old -> MANUAL_REFRESH_REQUIRED for shopee
      },
    });

    const result = await revalidateSocialDeskCandidate("campaign-1", NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.deal.freshnessStatus).toBe("MANUAL_REFRESH_REQUIRED");
      expect(result.postingBlocked).toBe(true);
      expect(result.postingBlockedReason).toBe("Refresh Shopee price before posting");
    }
  });

  it("E: a FRESH Shopee listing allows posting", async () => {
    mockTables({
      listing: {
        data: { is_active: true, last_seen_at: "2026-09-13T09:59:00.000Z", marketplace_id: "mp-shopee", marketplace: { name: "Shopee", slug: "shopee" } },
      },
    });

    const result = await revalidateSocialDeskCandidate("campaign-1", NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.deal.freshnessStatus).toBe("FRESH");
      expect(result.postingBlocked).toBe(false);
    }
  });

  it("F: a STALE website retailer listing warns but does not block posting", async () => {
    mockTables({
      listing: {
        data: { is_active: true, last_seen_at: "2026-09-11T12:00:00.000Z", marketplace_id: "mp-1", marketplace: { name: "SenHeng", slug: "senheng" } }, // ~46h old -> STALE
      },
    });

    const result = await revalidateSocialDeskCandidate("campaign-1", NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.deal.freshnessStatus).toBe("STALE");
      expect(result.postingBlocked).toBe(false);
    }
  });

  it("G: a VERY_STALE website retailer listing blocks posting with the exact expected message", async () => {
    mockTables({
      listing: {
        data: { is_active: true, last_seen_at: "2026-09-08T00:00:00.000Z", marketplace_id: "mp-1", marketplace: { name: "SenHeng", slug: "senheng" } }, // days old -> VERY_STALE
      },
    });

    const result = await revalidateSocialDeskCandidate("campaign-1", NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.deal.freshnessStatus).toBe("VERY_STALE");
      expect(result.postingBlocked).toBe(true);
      expect(result.postingBlockedReason).toBe("Price needs rechecking before posting");
    }
  });

  it("H: reflects the CURRENT persisted price, not a stale carousel value", async () => {
    mockTables({ deal: { data: { status: "active", starts_at: "2026-09-01T00:00:00.000Z", expires_at: null, current_price: 1599, reference_price: 1699, savings_amount: 100, discount_percent: 6, listing_id: "listing-1" } } });

    const result = await revalidateSocialDeskCandidate("campaign-1", NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.deal.currentPrice).toBe(1599);
      expect(result.deal.previousPrice).toBe(1699);
    }
  });

  it("never throws — a genuine DB failure resolves to status:'error', distinct from 'invalid'", async () => {
    fromSpy.mockImplementation(() => chain({ data: null, error: { message: "connection reset" } }));

    const result = await revalidateSocialDeskCandidate("campaign-1", NOW);

    expect(result.status).toBe("error");
  });
});
