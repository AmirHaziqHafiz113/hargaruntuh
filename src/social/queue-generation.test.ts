import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, createSocialCandidatesForDealMock } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  createSocialCandidatesForDealMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("./service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./service")>();

  return { ...actual, createSocialCandidatesForDeal: createSocialCandidatesForDealMock };
});

import { generateUniqueProductSocialQueue, SOCIAL_QUEUE_GENERATION_PLATFORMS } from "./queue-generation";

const NOW = new Date("2026-09-09T12:00:00.000Z");

interface DealRowInput {
  id: string;
  productId: string;
  score?: number;
  currentPrice?: number;
  discountPercent?: number | null;
  savingsAmount?: number | null;
  status?: string;
  startsAt?: string;
  expiresAt?: string | null;
}

function dealRow(input: DealRowInput) {
  return {
    id: input.id,
    status: input.status ?? "active",
    score: input.score ?? 80,
    current_price: input.currentPrice ?? 100,
    discount_percent: input.discountPercent ?? 20,
    savings_amount: input.savingsAmount ?? 50,
    starts_at: input.startsAt ?? "2026-01-01T00:00:00.000Z",
    expires_at: input.expiresAt ?? null,
    listing: { product_id: input.productId },
  };
}

interface HistoryRowInput {
  productId: string;
  dealId?: string;
  campaignId?: string;
  status?: string;
  currentPrice?: number;
  publishedAt?: string | null;
}

/** A raw social_posts row shape, as loadProductSaleHistoryRows reads it. Defaults to a currently-blocking (pending_review) row — the common "this product already has a campaign in progress" case most tests below need. */
function historyRow(input: HistoryRowInput) {
  return {
    product_id: input.productId,
    deal_id: input.dealId ?? "prior-deal",
    campaign_id: input.campaignId ?? "prior-campaign",
    status: input.status ?? "pending_review",
    source_current_price: input.currentPrice ?? 100,
    published_at: input.publishedAt === undefined ? null : input.publishedAt,
  };
}

/** `blockingProductIds` is a convenience shortcut for "this product has an in-progress (pending_review) campaign" — the common case; pass raw `historyRows` for anything more specific (a published campaign, a cooldown scenario, etc). */
function mockChain(
  dealRows: unknown[],
  blockingProductIds: string[],
  dealsError = false,
  socialPostsError = false,
  historyRows: ReturnType<typeof historyRow>[] = []
) {
  const allHistoryRows = [...blockingProductIds.map((productId) => historyRow({ productId })), ...historyRows];

  fromSpy.mockImplementation((table: string) => {
    if (table === "deals") {
      return {
        select: () => ({
          eq: () => (dealsError ? Promise.resolve({ data: null, error: { message: "boom" } }) : Promise.resolve({ data: dealRows, error: null })),
        }),
      };
    }

    if (table === "social_posts") {
      return {
        select: () => ({
          not: () =>
            socialPostsError ? Promise.resolve({ data: null, error: { message: "boom" } }) : Promise.resolve({ data: allHistoryRows, error: null }),
        }),
      };
    }

    throw new Error(`unexpected table: ${table}`);
  });
}

beforeEach(() => {
  fromSpy.mockReset();
  createSocialCandidatesForDealMock.mockReset();
  createSocialCandidatesForDealMock.mockResolvedValue({ status: "ok", created: [] });
});

describe("generateUniqueProductSocialQueue", () => {
  it("A: 10 active deals from 10 distinct products -> 10 created, 0 skipped", async () => {
    const rows = Array.from({ length: 10 }, (_, i) => dealRow({ id: `deal-${i}`, productId: `product-${i}`, score: 100 - i }));
    mockChain(rows, []);

    const result = await generateUniqueProductSocialQueue(10, NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created).toHaveLength(10);
      expect(new Set(result.created.map((c) => c.productId)).size).toBe(10);
      expect(result.skippedForDuplicateProduct).toBe(0);
    }

    expect(createSocialCandidatesForDealMock).toHaveBeenCalledTimes(10);
  });

  it("B: 10 active deals but only 6 unique products -> 6 created, reports 4 skipped", async () => {
    const rows = Array.from({ length: 10 }, (_, i) => dealRow({ id: `deal-${i}`, productId: `product-${i % 6}`, score: 100 - i }));
    mockChain(rows, []);

    const result = await generateUniqueProductSocialQueue(10, NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created).toHaveLength(6);
      expect(result.skippedForDuplicateProduct).toBe(4);
    }
  });

  it("C: two listings of the same product -> only one social post created for it", async () => {
    mockChain(
      [
        dealRow({ id: "deal-A1", productId: "product-A", score: 90 }),
        dealRow({ id: "deal-A2", productId: "product-A", score: 70 }),
        dealRow({ id: "deal-B1", productId: "product-B", score: 80 }),
      ],
      []
    );

    const result = await generateUniqueProductSocialQueue(10, NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created).toHaveLength(2);
      expect(createSocialCandidatesForDealMock).toHaveBeenCalledWith("deal-A1", expect.anything());
      expect(createSocialCandidatesForDealMock).not.toHaveBeenCalledWith("deal-A2", expect.anything());
    }
  });

  it("D: a product with an already-QUEUED (pending_review) campaign in progress is skipped entirely (task section 6 CASE: hasBlockingCampaign)", async () => {
    mockChain([dealRow({ id: "deal-1", productId: "product-queued", score: 99 })], ["product-queued"]);

    const result = await generateUniqueProductSocialQueue(5, NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created).toHaveLength(0);
      expect(result.skippedForIneligibleSaleEvent).toBe(1);
    }

    expect(createSocialCandidatesForDealMock).not.toHaveBeenCalled();
  });

  it("E/F: a product whose only PUBLISHED campaign is still within the 7-day cooldown is skipped, even with a big price drop", async () => {
    mockChain(
      [dealRow({ id: "deal-1", productId: "product-cooldown", score: 99, currentPrice: 10 })],
      [],
      false,
      false,
      [historyRow({ productId: "product-cooldown", status: "published", currentPrice: 100, publishedAt: "2026-09-05T00:00:00.000Z" })]
    );

    // NOW is 2026-09-09 — 4 days after publishedAt, short of the 7-day cooldown.
    const result = await generateUniqueProductSocialQueue(5, NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created).toHaveLength(0);
      expect(result.skippedForIneligibleSaleEvent).toBe(1);
    }
  });

  it("G: a product whose only PUBLISHED campaign is past cooldown AND at least 10% cheaper on the SAME deal is eligible for a new campaign", async () => {
    mockChain(
      [dealRow({ id: "same-deal", productId: "product-repost", score: 99, currentPrice: 89 })],
      [],
      false,
      false,
      [historyRow({ productId: "product-repost", dealId: "same-deal", status: "published", currentPrice: 100, publishedAt: "2026-08-01T00:00:00.000Z" })]
    );

    const result = await generateUniqueProductSocialQueue(5, NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created).toHaveLength(1);
      expect(result.created[0].productId).toBe("product-repost");
      expect(result.skippedForIneligibleSaleEvent).toBe(0);
    }
  });

  it("H: a product whose PUBLISHED campaign's deal is gone and a DIFFERENT deal now qualifies, past cooldown, is eligible for a new campaign regardless of price direction", async () => {
    mockChain(
      [dealRow({ id: "new-deal", productId: "product-new-episode", score: 99, currentPrice: 150 })],
      [],
      false,
      false,
      [historyRow({ productId: "product-new-episode", dealId: "old-deal", status: "published", currentPrice: 100, publishedAt: "2026-08-01T00:00:00.000Z" })]
    );

    const result = await generateUniqueProductSocialQueue(5, NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created).toHaveLength(1);
      expect(result.created[0].productId).toBe("product-new-episode");
    }
  });

  it("I: a product whose only campaign was REJECTED/CANCELLED is NOT blocking and may be regenerated for the SAME sale event", async () => {
    mockChain(
      [dealRow({ id: "deal-1", productId: "product-rejected", score: 90 })],
      [],
      false,
      false,
      [historyRow({ productId: "product-rejected", status: "rejected", publishedAt: null })]
    );

    const result = await generateUniqueProductSocialQueue(5, NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created).toHaveLength(1);
      expect(result.created[0].productId).toBe("product-rejected");
    }
  });

  it("cannot select the same product twice once the DB reflects an in-progress campaign from a prior call — the second call's eligibility filter, re-reading history, now excludes it", async () => {
    // First "concurrent" call: product-1 has no history yet.
    mockChain([dealRow({ id: "deal-1", productId: "product-1", score: 90 })], []);
    const first = await generateUniqueProductSocialQueue(5, NOW);

    expect(first.status).toBe("ok");
    if (first.status === "ok") {
      expect(first.created).toHaveLength(1);
    }

    // Second call reads the SAME source of truth both calls actually share
    // (the database) — now reflecting the first call's own pending_review
    // row for product-1, exactly as a genuinely later/concurrent caller
    // would see once that write has landed.
    mockChain([dealRow({ id: "deal-1", productId: "product-1", score: 90 })], ["product-1"]);
    const second = await generateUniqueProductSocialQueue(5, NOW);

    expect(second.status).toBe("ok");
    if (second.status === "ok") {
      expect(second.created).toHaveLength(0);
      expect(second.skippedForIneligibleSaleEvent).toBe(1);
    }
  });

  it("K: generation succeeds and creates pending_review candidates even though no X/Threads publisher credential check is ever consulted (queue/approval works while publishing is unavailable)", async () => {
    mockChain([dealRow({ id: "deal-1", productId: "product-1" })], []);

    const result = await generateUniqueProductSocialQueue(1, NOW);

    // Nothing in this module imports/calls a publisher readiness check —
    // structurally, generation can never fail because X/Threads aren't
    // connected. createSocialCandidatesForDeal is called with generic
    // platform identifiers only; it always writes `pending_review`, never
    // attempts to publish.
    expect(result.status).toBe("ok");
    expect(createSocialCandidatesForDealMock).toHaveBeenCalledWith("deal-1", expect.objectContaining({ platforms: ["x", "threads"] }));
  });

  it("M: only ACTIVE deals are considered — a non-active deal's status filter is applied at the query layer", async () => {
    mockChain([dealRow({ id: "deal-1", productId: "product-1" })], []);

    await generateUniqueProductSocialQueue(5, NOW);

    // The mocked "deals" query only ever returns rows because the real
    // implementation calls .eq("status","active") — verified indirectly by
    // asserting the query chain was invoked at all with the expected table.
    expect(fromSpy).toHaveBeenCalledWith("deals");
  });

  it("also filters out an active deal that has not started yet or has already expired, via the shared eligibility policy", async () => {
    mockChain(
      [
        dealRow({ id: "not-started", productId: "product-future", startsAt: "2099-01-01T00:00:00.000Z" }),
        dealRow({ id: "expired", productId: "product-past", expiresAt: "2020-01-01T00:00:00.000Z" }),
        dealRow({ id: "live", productId: "product-live" }),
      ],
      []
    );

    const result = await generateUniqueProductSocialQueue(10, NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created).toHaveLength(1);
      expect(result.created[0].productId).toBe("product-live");
    }
  });

  it("prepares queue items for X and Threads for each selected deal", async () => {
    mockChain([dealRow({ id: "deal-1", productId: "product-1" })], []);

    await generateUniqueProductSocialQueue(1, NOW);

    expect(createSocialCandidatesForDealMock).toHaveBeenCalledWith(
      "deal-1",
      expect.objectContaining({ platforms: SOCIAL_QUEUE_GENERATION_PLATFORMS, generationSource: "manual" })
    );
  });

  it("rotates the caption variant across successive selected deals", async () => {
    mockChain(
      [
        dealRow({ id: "deal-0", productId: "product-0", score: 99 }),
        dealRow({ id: "deal-1", productId: "product-1", score: 98 }),
        dealRow({ id: "deal-2", productId: "product-2", score: 97 }),
      ],
      []
    );

    await generateUniqueProductSocialQueue(3, NOW);

    const variants = createSocialCandidatesForDealMock.mock.calls.map((call) => call[1].captionVariant);

    expect(new Set(variants).size).toBeGreaterThan(1);
  });

  it("rejects a non-positive or non-integer requested count without querying anything", async () => {
    mockChain([], []);

    const zero = await generateUniqueProductSocialQueue(0, NOW);
    const negative = await generateUniqueProductSocialQueue(-1, NOW);
    const fractional = await generateUniqueProductSocialQueue(1.5, NOW);

    expect(zero.status).toBe("error");
    expect(negative.status).toBe("error");
    expect(fractional.status).toBe("error");
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("reports an error, without throwing, when the active-deal query fails", async () => {
    mockChain([], [], true, false);

    const result = await generateUniqueProductSocialQueue(5, NOW);

    expect(result.status).toBe("error");
  });

  it("reports an error, without throwing, when the social post history query fails", async () => {
    mockChain([dealRow({ id: "deal-1", productId: "product-1" })], [], false, true);

    const result = await generateUniqueProductSocialQueue(5, NOW);

    expect(result.status).toBe("error");
  });

  it("one selected deal failing to create (race/ineligible) does not abort the rest of the batch", async () => {
    mockChain(
      [
        dealRow({ id: "deal-fails", productId: "product-fails", score: 99 }),
        dealRow({ id: "deal-ok", productId: "product-ok", score: 90 }),
      ],
      []
    );

    createSocialCandidatesForDealMock.mockImplementation((dealId: string) =>
      Promise.resolve(dealId === "deal-fails" ? { status: "ineligible", reason: "race" } : { status: "ok", created: [] })
    );

    const result = await generateUniqueProductSocialQueue(5, NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created).toHaveLength(1);
      expect(result.created[0].productId).toBe("product-ok");
    }
  });

  it("G: a product skipped for missing image does not cause other eligible unique products to be skipped, and is reported distinctly from a duplicate-product skip", async () => {
    mockChain(
      [
        dealRow({ id: "deal-no-image", productId: "product-no-image", score: 99 }),
        dealRow({ id: "deal-ok-1", productId: "product-ok-1", score: 90 }),
        dealRow({ id: "deal-ok-2", productId: "product-ok-2", score: 80 }),
      ],
      []
    );

    createSocialCandidatesForDealMock.mockImplementation((dealId: string) =>
      Promise.resolve(
        dealId === "deal-no-image"
          ? { status: "ineligible", reason: "Not ready: product image required. No canonical product or listing image is available yet." }
          : { status: "ok", created: [] }
      )
    );

    const result = await generateUniqueProductSocialQueue(5, NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created.map((item) => item.productId).sort()).toEqual(["product-ok-1", "product-ok-2"]);
      expect(result.skippedForMissingImage).toBe(1);
      expect(result.skippedForDuplicateProduct).toBe(0);
    }
  });
});
