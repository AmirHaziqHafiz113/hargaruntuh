import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { analyzeAutoSocialDryRun } from "./dry-run";
import { AUTO_SOCIAL_POLICY_CONFIG } from "./config";

beforeEach(() => {
  fromSpy.mockReset();
});

interface FakeRow {
  id: string;
  status: string;
  score: number;
  discount_percent: number | null;
  savings_amount: number | null;
  management_source: string;
  listing: { product: { name: string; slug: string | null } | null } | null;
}

function mockSelectChain(rows: FakeRow[] | null, error: { message: string } | null = null) {
  fromSpy.mockReturnValue({
    select: () => ({
      eq: () => Promise.resolve({ data: rows, error }),
    }),
  });
}

describe("analyzeAutoSocialDryRun — no writes", () => {
  it("never calls insert/update/delete on the mocked client (would throw — not stubbed)", async () => {
    mockSelectChain([]);

    const result = await analyzeAutoSocialDryRun();

    expect(result.status).toBe("ok");
    // The mock's `from()` only ever returns a `select` method — if this
    // function ever called `.insert(...)`/`.update(...)`/`.delete(...)`,
    // that property would be `undefined` and calling it would throw,
    // which vitest would report as a failing promise rejection here.
  });

  it("only ever calls supabaseAdmin.from('deals')", async () => {
    mockSelectChain([]);

    await analyzeAutoSocialDryRun();

    expect(fromSpy).toHaveBeenCalledWith("deals");
    expect(fromSpy).toHaveBeenCalledTimes(1);
  });
});

describe("analyzeAutoSocialDryRun — output shape", () => {
  it("reports eligible:true with no reason for a qualifying deal", async () => {
    mockSelectChain([
      {
        id: "deal-1",
        status: "active",
        score: 90,
        discount_percent: 30,
        savings_amount: 100,
        management_source: "automated",
        listing: { product: { name: "Gaming Monitor", slug: "gaming-monitor" } },
      },
    ]);

    const result = await analyzeAutoSocialDryRun();

    expect(result).toEqual({
      status: "ok",
      deals: [
        {
          dealId: "deal-1",
          productName: "Gaming Monitor",
          productSlug: "gaming-monitor",
          score: 90,
          discountPercent: 30,
          savingsAmount: 100,
          managementSource: "automated",
          eligible: true,
          reason: undefined,
        },
      ],
    });
  });

  it("reports eligible:false with a reason for a low-score deal", async () => {
    mockSelectChain([
      {
        id: "deal-2",
        status: "active",
        score: 10,
        discount_percent: 30,
        savings_amount: 100,
        management_source: "automated",
        listing: { product: { name: "Cheap Item", slug: "cheap-item" } },
      },
    ]);

    const result = await analyzeAutoSocialDryRun();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.deals[0].eligible).toBe(false);
      expect(result.deals[0].reason).toMatch(/score/i);
    }
  });

  it("reports eligible:false with a manual-deal reason for a manually managed deal, rather than omitting it", async () => {
    mockSelectChain([
      {
        id: "deal-3",
        status: "active",
        score: 95,
        discount_percent: 40,
        savings_amount: 200,
        management_source: "manual",
        listing: { product: { name: "Curated Pick", slug: "curated-pick" } },
      },
    ]);

    const result = await analyzeAutoSocialDryRun();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.deals).toHaveLength(1);
      expect(result.deals[0].eligible).toBe(false);
      expect(result.deals[0].reason).toMatch(/manual/i);
    }
  });

  it("returns status:error when the query fails, without throwing", async () => {
    mockSelectChain(null, { message: "connection reset" });

    const result = await analyzeAutoSocialDryRun();

    expect(result).toEqual({ status: "error" });
  });

  it("returns status:error (never throws) when the client itself throws", async () => {
    fromSpy.mockImplementation(() => {
      throw new Error("boom");
    });

    const result = await analyzeAutoSocialDryRun();

    expect(result).toEqual({ status: "error" });
  });

  it("uses the AUTO_SOCIAL_POLICY_CONFIG default thresholds when no config override is given", async () => {
    mockSelectChain([
      {
        id: "deal-4",
        status: "active",
        score: AUTO_SOCIAL_POLICY_CONFIG.minScore,
        discount_percent: AUTO_SOCIAL_POLICY_CONFIG.minDiscountPercent,
        savings_amount: 0,
        management_source: "automated",
        listing: { product: { name: "Boundary Item", slug: "boundary-item" } },
      },
    ]);

    const result = await analyzeAutoSocialDryRun();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.deals[0].eligible).toBe(true);
    }
  });
});
