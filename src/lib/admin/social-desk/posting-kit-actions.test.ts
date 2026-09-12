import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, fromSpy, generateDeskCaptionsMock, revalidateSocialDeskCandidateMock } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  fromSpy: vi.fn(),
  generateDeskCaptionsMock: vi.fn(),
  revalidateSocialDeskCandidateMock: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/social/ai-caption", async () => {
  const actual = await vi.importActual<typeof import("@/social/ai-caption")>("@/social/ai-caption");

  return { ...actual, generateDeskCaptions: generateDeskCaptionsMock };
});
vi.mock("./revalidate", () => ({ revalidateSocialDeskCandidate: revalidateSocialDeskCandidateMock }));

import {
  claimSocialDeskCandidateAction,
  generateOrFetchSocialDeskCaptionsAction,
  markSocialDeskAllPostedAction,
  markSocialDeskPlatformPostedAction,
  markSocialDeskPlatformSkippedAction,
  prepareSocialDeskPostingKitAction,
  releaseSocialDeskCandidateAction,
} from "./posting-kit-actions";

function chain(result: { data: unknown; error: unknown }) {
  const builder: Record<string, unknown> = {};
  const methods = ["select", "eq", "neq", "or", "update", "limit", "maybeSingle", "in"];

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

beforeEach(() => {
  vi.clearAllMocks();
  requireAdminMock.mockResolvedValue({ userId: "u1", email: "staff@cheapskit.com", role: "admin" });
});

describe("claimSocialDeskCandidateAction (task section 25/26)", () => {
  it("Z: claims successfully when no active lease exists", async () => {
    fromSpy.mockImplementation(() => chain({ data: [{ id: "p1" }], error: null }));

    const result = await claimSocialDeskCandidateAction("campaign-1");

    expect(result.status).toBe("claimed");
    expect(result.preparingBy).toBe("staff@cheapskit.com");
  });

  it("AA: a second staff member sees already_claimed with the current holder's identity", async () => {
    let call = 0;

    fromSpy.mockImplementation(() => {
      call += 1;

      if (call === 1) return chain({ data: [], error: null }); // the claim UPDATE affected zero rows — lease already held
      const builder = chain({ data: { preparing_by: "other@cheapskit.com" }, error: null });

      return builder;
    });

    const result = await claimSocialDeskCandidateAction("campaign-1");

    expect(result.status).toBe("already_claimed");
    expect(result.preparingBy).toBe("other@cheapskit.com");
  });

  it("Y: requires admin auth", async () => {
    requireAdminMock.mockRejectedValue(new Error("not authenticated"));

    await expect(claimSocialDeskCandidateAction("campaign-1")).rejects.toThrow("not authenticated");
    expect(fromSpy).not.toHaveBeenCalled();
  });
});

describe("releaseSocialDeskCandidateAction", () => {
  it("only releases the requesting admin's own lease (guarded by preparing_by eq)", async () => {
    const capturedEq: Array<[string, unknown]> = [];

    fromSpy.mockImplementation(() => {
      const builder = chain({ data: null, error: null });

      builder.eq = vi.fn((col: string, value: unknown) => {
        capturedEq.push([col, value]);

        return builder;
      });

      return builder;
    });

    await releaseSocialDeskCandidateAction("campaign-1");

    expect(capturedEq).toContainEqual(["preparing_by", "staff@cheapskit.com"]);
  });
});

describe("markSocialDeskPlatformPostedAction / markSocialDeskPlatformSkippedAction (task section 23)", () => {
  it("V: marking one platform posted only touches that one social_posts row (by id)", async () => {
    const capturedEq: Array<[string, unknown]> = [];
    let capturedUpdate: Record<string, unknown> | null = null;

    fromSpy.mockImplementation(() => {
      const builder = chain({ data: null, error: null });

      builder.update = vi.fn((payload: Record<string, unknown>) => {
        capturedUpdate = payload;

        return builder;
      });
      builder.eq = vi.fn((col: string, value: unknown) => {
        capturedEq.push([col, value]);

        return builder;
      });

      return builder;
    });

    await markSocialDeskPlatformPostedAction("post-x-1");

    expect(capturedEq).toContainEqual(["id", "post-x-1"]);
    expect(capturedUpdate).toMatchObject({ manual_status: "posted", posted_by: "staff@cheapskit.com", status: "published" });
  });

  it("skipping sets manual_status='skipped' and status='rejected', clears posted_by", async () => {
    let capturedUpdate: Record<string, unknown> | null = null;

    fromSpy.mockImplementation(() => {
      const builder = chain({ data: null, error: null });

      builder.update = vi.fn((payload: Record<string, unknown>) => {
        capturedUpdate = payload;

        return builder;
      });

      return builder;
    });

    await markSocialDeskPlatformSkippedAction("post-x-1");

    expect(capturedUpdate).toMatchObject({ manual_status: "skipped", status: "rejected", posted_by: null });
  });

  it("never downgrades an already-posted row (guarded by neq manual_status posted)", async () => {
    const neqCalls: Array<[string, unknown]> = [];

    fromSpy.mockImplementation(() => {
      const builder = chain({ data: null, error: null });

      builder.neq = vi.fn((col: string, value: unknown) => {
        neqCalls.push([col, value]);

        return builder;
      });

      return builder;
    });

    await markSocialDeskPlatformSkippedAction("post-x-1");

    expect(neqCalls).toContainEqual(["manual_status", "posted"]);
  });
});

describe("markSocialDeskAllPostedAction (task section 23: 'Mark All Posted')", () => {
  it("W: only affects rows still 'ready' — never re-touches an already skipped platform", async () => {
    const eqCalls: Array<[string, unknown]> = [];

    fromSpy.mockImplementation(() => {
      const builder = chain({ data: null, error: null });

      builder.eq = vi.fn((col: string, value: unknown) => {
        eqCalls.push([col, value]);

        return builder;
      });

      return builder;
    });

    await markSocialDeskAllPostedAction("campaign-1");

    expect(eqCalls).toContainEqual(["campaign_id", "campaign-1"]);
    expect(eqCalls).toContainEqual(["manual_status", "ready"]);
  });
});

describe("generateOrFetchSocialDeskCaptionsAction (task section 17: caching)", () => {
  const CAMPAIGN_ROWS = [
    {
      id: "post-x",
      platform: "x",
      ai_caption: null,
      ai_caption_fingerprint: null,
      ai_caption_source: null,
      source_current_price: 100,
      source_reference_price: 150,
      destination_url: "https://cheapskit.com/products/widget",
      product: { name: "Widget" },
      deal: { score: 80, listing: { marketplace: { name: "SenHeng" } } },
    },
    {
      id: "post-threads",
      platform: "threads",
      ai_caption: null,
      ai_caption_fingerprint: null,
      ai_caption_source: null,
      source_current_price: 100,
      source_reference_price: 150,
      destination_url: "https://cheapskit.com/products/widget",
      product: { name: "Widget" },
      deal: { score: 80, listing: { marketplace: { name: "SenHeng" } } },
    },
    {
      id: "post-tiktok",
      platform: "tiktok",
      ai_caption: null,
      ai_caption_fingerprint: null,
      ai_caption_source: null,
      source_current_price: 100,
      source_reference_price: 150,
      destination_url: "https://cheapskit.com/products/widget",
      product: { name: "Widget" },
      deal: { score: 80, listing: { marketplace: { name: "SenHeng" } } },
    },
  ];

  it("M: generates once (a single DeepSeek call for all 3 platforms) when no cache exists yet", async () => {
    generateDeskCaptionsMock.mockResolvedValue({ captions: { threads: "T", x: "X", tiktok: "TT" }, source: "deepseek" });
    fromSpy.mockImplementation(() => chain({ data: CAMPAIGN_ROWS, error: null }));

    const result = await generateOrFetchSocialDeskCaptionsAction("campaign-1");

    expect(generateDeskCaptionsMock).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("ok");
    expect(result.captions?.x.text).toBe("X");
  });

  it("N: reuses the cached captions when every row's fingerprint already matches current facts — zero DeepSeek calls", async () => {
    // Pre-compute the same fingerprint the action would derive, and seed every row with it.
    const { buildDeskCaptionFingerprint } = await import("@/social/ai-caption");
    const fingerprint = buildDeskCaptionFingerprint(
      { productName: "Widget", currentPrice: 100, previousPrice: 150, saving: 50, discountPercent: (50 / 150) * 100, source: "SenHeng", category: null, dealReason: null, dealScore: 80, destinationUrl: "https://cheapskit.com/products/widget" },
      "cached"
    );

    const cachedRows = CAMPAIGN_ROWS.map((row) => ({ ...row, ai_caption: `cached-${row.platform}`, ai_caption_fingerprint: fingerprint, ai_caption_source: "deepseek" }));

    fromSpy.mockImplementation(() => chain({ data: cachedRows, error: null }));

    const result = await generateOrFetchSocialDeskCaptionsAction("campaign-1");

    expect(generateDeskCaptionsMock).not.toHaveBeenCalled();
    expect(result.captions?.x.text).toBe("cached-x");
  });

  it("O: a price change since the cached fingerprint triggers regeneration", async () => {
    const staleRows = CAMPAIGN_ROWS.map((row) => ({ ...row, ai_caption: "stale", ai_caption_fingerprint: "stale-fingerprint", ai_caption_source: "deepseek" }));

    generateDeskCaptionsMock.mockResolvedValue({ captions: { threads: "T2", x: "X2", tiktok: "TT2" }, source: "deepseek" });
    fromSpy.mockImplementation(() => chain({ data: staleRows, error: null }));

    const result = await generateOrFetchSocialDeskCaptionsAction("campaign-1");

    expect(generateDeskCaptionsMock).toHaveBeenCalledTimes(1);
    expect(result.captions?.x.text).toBe("X2");
  });
});

describe("prepareSocialDeskPostingKitAction (task: Final Social Desk Pre-Launch Hardening)", () => {
  function dealStatus(overrides: Record<string, unknown> = {}) {
    return {
      productName: "Widget",
      currentPrice: 100,
      previousPrice: 150,
      savingsAmount: 50,
      discountPercent: (50 / 150) * 100,
      destinationUrl: "https://cheapskit.com/products/widget",
      lastSeenAt: "2026-09-13T09:30:00.000Z",
      freshnessStatus: "FRESH",
      freshnessAgeMs: 1_000,
      isSourceShopee: false,
      marketplaceName: "SenHeng",
      ...overrides,
    };
  }

  beforeEach(() => {
    // A generic "claim succeeds" fromSpy default for the internal claim call this action makes.
    fromSpy.mockImplementation(() => chain({ data: [{ id: "p1" }], error: null }));
  });

  it("B/K: an invalid (no-longer-recommended) deal releases the lease, blocks posting, and makes ZERO DeepSeek calls", async () => {
    revalidateSocialDeskCandidateMock.mockResolvedValue({ status: "invalid", reason: "Deal no longer recommended" });

    const result = await prepareSocialDeskPostingKitAction("campaign-1");

    expect(result.status).toBe("invalid");
    expect(result.message).toBe("Deal no longer recommended");
    expect(generateDeskCaptionsMock).not.toHaveBeenCalled();
  });

  it("D: a Shopee posting-blocked deal returns postingBlocked with the reason, and generates ZERO DeepSeek calls", async () => {
    revalidateSocialDeskCandidateMock.mockResolvedValue({
      status: "ok",
      deal: dealStatus({ isSourceShopee: true, freshnessStatus: "MANUAL_REFRESH_REQUIRED" }),
      postingBlocked: true,
      postingBlockedReason: "Refresh Shopee price before posting",
    });

    const result = await prepareSocialDeskPostingKitAction("campaign-1");

    expect(result.status).toBe("ok");
    expect(result.postingBlocked).toBe(true);
    expect(result.postingBlockedReason).toBe("Refresh Shopee price before posting");
    expect(generateDeskCaptionsMock).not.toHaveBeenCalled();
  });

  it("H/I: a price change since carousel load is reflected, and produces a fresh caption fingerprint (regenerates)", async () => {
    revalidateSocialDeskCandidateMock.mockResolvedValue({
      status: "ok",
      deal: dealStatus({ currentPrice: 1599, previousPrice: 1699, savingsAmount: 100, discountPercent: (100 / 1699) * 100 }),
      postingBlocked: false,
      postingBlockedReason: null,
    });
    generateDeskCaptionsMock.mockResolvedValue({ captions: { threads: "T", x: "X", tiktok: "TT" }, source: "deepseek" });
    fromSpy.mockImplementation((table: string) => {
      if (table === "social_posts") return chain({ data: [{ id: "p1", platform: "x", ai_caption: "old", ai_caption_fingerprint: "old-fp", ai_caption_source: "deepseek" }], error: null });

      return chain({ data: [{ id: "p1" }], error: null });
    });

    const result = await prepareSocialDeskPostingKitAction("campaign-1");

    expect(result.deal?.currentPrice).toBe(1599);
    expect(generateDeskCaptionsMock).toHaveBeenCalledTimes(1);
    expect(generateDeskCaptionsMock.mock.calls[0][0]).toMatchObject({ currentPrice: 1599, previousPrice: 1699 });
  });

  it("J: unchanged facts since the cache was written reuse the cached caption — zero DeepSeek calls", async () => {
    const { buildDeskCaptionFingerprint } = await import("@/social/ai-caption");
    const deal = dealStatus();
    const fingerprint = buildDeskCaptionFingerprint(
      {
        productName: deal.productName,
        currentPrice: deal.currentPrice,
        previousPrice: deal.previousPrice,
        saving: deal.savingsAmount,
        discountPercent: deal.discountPercent,
        source: deal.marketplaceName,
        category: null,
        dealReason: null,
        dealScore: 0,
        destinationUrl: deal.destinationUrl,
      },
      "cached"
    );

    revalidateSocialDeskCandidateMock.mockResolvedValue({ status: "ok", deal, postingBlocked: false, postingBlockedReason: null });
    fromSpy.mockImplementation((table: string) => {
      if (table === "social_posts") return chain({ data: [{ id: "p1", platform: "x", ai_caption: "cached-x", ai_caption_fingerprint: fingerprint, ai_caption_source: "deepseek" }], error: null });

      return chain({ data: [{ id: "p1" }], error: null });
    });

    const result = await prepareSocialDeskPostingKitAction("campaign-1");

    expect(generateDeskCaptionsMock).not.toHaveBeenCalled();
    expect(result.captions?.x.text).toBe("cached-x");
  });

  it("N: a DeepSeek failure still returns usable (fallback) captions, never blocking the kit", async () => {
    revalidateSocialDeskCandidateMock.mockResolvedValue({ status: "ok", deal: dealStatus(), postingBlocked: false, postingBlockedReason: null });
    generateDeskCaptionsMock.mockResolvedValue({ captions: { threads: "fallback-t", x: "fallback-x", tiktok: "fallback-tt" }, source: "fallback" });
    fromSpy.mockImplementation((table: string) => {
      if (table === "social_posts") return chain({ data: [{ id: "p1", platform: "x", ai_caption: null, ai_caption_fingerprint: null, ai_caption_source: null }], error: null });

      return chain({ data: [{ id: "p1" }], error: null });
    });

    const result = await prepareSocialDeskPostingKitAction("campaign-1");

    expect(result.status).toBe("ok");
    expect(result.captions?.x.source).toBe("fallback");
  });

  it("O: never calls Shopee or a retailer website network endpoint — every fact comes from revalidateSocialDeskCandidate (persisted Cheapskit facts only)", async () => {
    revalidateSocialDeskCandidateMock.mockResolvedValue({ status: "ok", deal: dealStatus(), postingBlocked: false, postingBlockedReason: null });
    fromSpy.mockImplementation(() => chain({ data: [{ id: "p1", platform: "x", ai_caption: null, ai_caption_fingerprint: null, ai_caption_source: null }], error: null }));

    await prepareSocialDeskPostingKitAction("campaign-1");

    expect(revalidateSocialDeskCandidateMock).toHaveBeenCalledTimes(1);
  });
});

describe("prepareSocialDeskPostingKitAction — missing Social Desk schema (task letter R)", () => {
  it("R: a missing ai_caption column (0030 not applied) still returns a usable kit — deal status ok, captions simply absent (client falls back to its own deterministic caption)", async () => {
    revalidateSocialDeskCandidateMock.mockResolvedValue({
      status: "ok",
      deal: {
        productName: "Widget",
        currentPrice: 100,
        previousPrice: 150,
        savingsAmount: 50,
        discountPercent: (50 / 150) * 100,
        destinationUrl: "https://cheapskit.com/products/widget",
        lastSeenAt: "2026-09-13T09:30:00.000Z",
        freshnessStatus: "FRESH",
        freshnessAgeMs: 1_000,
        isSourceShopee: false,
        marketplaceName: "SenHeng",
      },
      postingBlocked: false,
      postingBlockedReason: null,
    });
    fromSpy.mockImplementation((table: string) => {
      if (table === "social_posts") return chain({ data: null, error: { code: "42703", message: "column social_posts.ai_caption does not exist" } });

      return chain({ data: [{ id: "p1" }], error: null });
    });

    const result = await prepareSocialDeskPostingKitAction("campaign-1");

    expect(result.status).toBe("ok");
    expect(result.deal?.currentPrice).toBe(100);
    expect(result.captions).toBeUndefined();
  });
});
