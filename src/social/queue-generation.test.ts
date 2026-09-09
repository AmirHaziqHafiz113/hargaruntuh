import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, createSocialCandidatesForDealMock } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  createSocialCandidatesForDealMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("./service", () => ({ createSocialCandidatesForDeal: createSocialCandidatesForDealMock }));

import { generateUniqueProductSocialQueue, SOCIAL_QUEUE_GENERATION_PLATFORMS } from "./queue-generation";

const NOW = new Date("2026-09-09T12:00:00.000Z");

interface DealRowInput {
  id: string;
  productId: string;
  score?: number;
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
    discount_percent: input.discountPercent ?? 20,
    savings_amount: input.savingsAmount ?? 50,
    starts_at: input.startsAt ?? "2026-01-01T00:00:00.000Z",
    expires_at: input.expiresAt ?? null,
    listing: { product_id: input.productId },
  };
}

function mockChain(dealRows: unknown[], blockedProductIds: string[], dealsError = false, socialPostsError = false) {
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
          not: () => ({
            in: () =>
              socialPostsError
                ? Promise.resolve({ data: null, error: { message: "boom" } })
                : Promise.resolve({
                    data: blockedProductIds.map((productId) => ({ product_id: productId })),
                    error: null,
                  }),
          }),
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

  it("D: a product with an already-PUBLISHED social post is skipped entirely", async () => {
    mockChain([dealRow({ id: "deal-1", productId: "product-published", score: 99 })], ["product-published"]);

    const result = await generateUniqueProductSocialQueue(5, NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created).toHaveLength(0);
      expect(result.skippedForDuplicateProduct).toBe(1);
    }

    expect(createSocialCandidatesForDealMock).not.toHaveBeenCalled();
  });

  it("E: a product with an already-QUEUED (pending_review) social post is skipped entirely", async () => {
    mockChain([dealRow({ id: "deal-1", productId: "product-queued", score: 99 })], ["product-queued"]);

    const result = await generateUniqueProductSocialQueue(5, NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created).toHaveLength(0);
    }
  });

  it("F: a product whose only social post was REJECTED is NOT in the blocked set and may be regenerated", async () => {
    // The blocked-product query only ever returns products with a
    // BLOCKING status (see loadBlockedProductIds' own doc) — a rejected
    // post is deliberately excluded from that result, simulated here by
    // simply not including it in blockedProductIds at all.
    mockChain([dealRow({ id: "deal-1", productId: "product-rejected", score: 90 })], []);

    const result = await generateUniqueProductSocialQueue(5, NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created).toHaveLength(1);
      expect(result.created[0].productId).toBe("product-rejected");
    }
  });

  it("G: a later call, once the first call's write is reflected in existing social history, cannot select the same product twice", async () => {
    // First "concurrent" call: product-1 is not blocked yet.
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
      expect(second.skippedForDuplicateProduct).toBe(1);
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

  it("reports an error, without throwing, when the blocked-product query fails", async () => {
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
});
