import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

const NOW = new Date("2026-09-13T10:00:00.000Z"); // ~06:00 PM MYT on 13 Sep

function chain(result: { data: unknown; error: unknown; count?: number }) {
  const builder: Record<string, unknown> = {};
  const methods = ["select", "eq", "neq", "in", "not", "gte", "order", "limit", "maybeSingle"];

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

function socialPostRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "post-1",
    campaign_id: "campaign-1",
    product_id: "product-1",
    deal_id: "deal-1",
    platform: "x",
    status: "pending_review",
    manual_status: "ready",
    posted_by: null,
    ai_caption: null,
    ai_caption_fingerprint: null,
    ai_caption_source: null,
    preparing_by: null,
    preparing_until: null,
    caption: "fallback text",
    destination_url: "https://cheapskit.com/products/widget",
    image_url: "https://cheapskit.com/img.jpg",
    source_current_price: 100,
    source_reference_price: 150,
    created_at: "2026-09-13T09:00:00.000Z", // today MYT
    product: { name: "Widget", slug: "widget" },
    deal: { score: 80, listing: { marketplace: { name: "SenHeng", slug: "senheng" } } },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules(); // the module keeps a per-isolate schema-missing circuit breaker that must not leak between these tests
});

describe("loadSocialDeskTodayView", () => {
  it("I: two platform rows sharing one campaign_id collapse into ONE candidate card", async () => {
    const rows = [socialPostRow({ id: "p1", platform: "x" }), socialPostRow({ id: "p2", platform: "threads" })];

    fromSpy.mockImplementation((table: string) => {
      if (table === "social_posts") return chain({ data: rows, error: null });
      if (table === "products") return chain({ data: null, error: null, count: 10 });

      return chain({ data: null, error: null });
    });

    const { loadSocialDeskTodayView } = await import("./today-queries");
    const view = await loadSocialDeskTodayView(NOW);

    expect(view.status).toBe("ok");
    expect(view.candidates).toHaveLength(1);
    expect(view.candidates[0].campaignId).toBe("campaign-1");
    expect(Object.keys(view.candidates[0].platforms).sort()).toEqual(["threads", "x"]);
  });

  it("J: two DIFFERENT products/campaigns never collapse into one card", async () => {
    const rows = [
      socialPostRow({ id: "p1", campaign_id: "campaign-1", product_id: "product-1" }),
      socialPostRow({ id: "p2", campaign_id: "campaign-2", product_id: "product-2", product: { name: "Other", slug: "other" } }),
    ];

    fromSpy.mockImplementation((table: string) => {
      if (table === "social_posts") return chain({ data: rows, error: null });
      if (table === "products") return chain({ data: null, error: null, count: 10 });

      return chain({ data: null, error: null });
    });

    const { loadSocialDeskTodayView } = await import("./today-queries");
    const view = await loadSocialDeskTodayView(NOW);

    expect(view.candidates).toHaveLength(2);
  });

  it("D: a first-time-qualifying Shopee campaign is labeled SHOPEE FIND", async () => {
    const rows = [
      socialPostRow({ deal: { score: 80, listing: { marketplace: { name: "Shopee", slug: "shopee" } } } }),
    ];

    fromSpy.mockImplementation((table: string) => {
      if (table === "social_posts") return chain({ data: rows, error: null });
      if (table === "products") return chain({ data: null, error: null, count: 10 });

      return chain({ data: null, error: null });
    });

    const { loadSocialDeskTodayView } = await import("./today-queries");
    const view = await loadSocialDeskTodayView(NOW);

    expect(view.candidates[0].eventLabel).toBe("SHOPEE FIND");
    expect(view.candidates[0].isSourceShopee).toBe(true);
  });

  it("B/O: a missing schema (manual_status column absent) degrades to status:'unavailable', never throws", async () => {
    fromSpy.mockImplementation(() => chain({ data: null, error: { code: "42703", message: "column social_posts.manual_status does not exist" } }));

    const { loadSocialDeskTodayView } = await import("./today-queries");
    const view = await loadSocialDeskTodayView(NOW);

    expect(view.status).toBe("unavailable");
    expect(view.reason).toBe("FEATURE_SCHEMA_MISSING");
    expect(view.candidates).toEqual([]);
  });

  it("G: filters strictly by the Asia/Kuala_Lumpur calendar day boundary, not raw UTC midnight", async () => {
    let gteArgs: [string, string] | null = null;

    fromSpy.mockImplementation((table: string) => {
      if (table === "social_posts") {
        const builder = chain({ data: [], error: null });

        builder.gte = vi.fn((col: string, value: string) => {
          gteArgs = [col, value];

          return builder;
        });

        return builder;
      }
      if (table === "products") return chain({ data: null, error: null, count: 0 });

      return chain({ data: null, error: null });
    });

    const { loadSocialDeskTodayView } = await import("./today-queries");

    await loadSocialDeskTodayView(NOW); // NOW = 2026-09-13T10:00:00Z = 2026-09-13 18:00 MYT

    expect(gteArgs).not.toBeNull();
    expect(gteArgs![0]).toBe("created_at");
    // Asia/Kuala_Lumpur midnight on 13 Sep 2026 = 2026-09-12T16:00:00.000Z (UTC+8).
    expect(gteArgs![1]).toBe("2026-09-12T16:00:00.000Z");
  });

  it("no eligible campaigns today -> empty candidates, never throws", async () => {
    fromSpy.mockImplementation((table: string) => {
      if (table === "social_posts") return chain({ data: [], error: null });
      if (table === "products") return chain({ data: null, error: null, count: 0 });

      return chain({ data: null, error: null });
    });

    const { loadSocialDeskTodayView } = await import("./today-queries");
    const view = await loadSocialDeskTodayView(NOW);

    expect(view.status).toBe("ok");
    expect(view.candidates).toEqual([]);
  });
});
