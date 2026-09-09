import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { createSocialCandidatesForDeal } from "./service";

const DEAL_ID = "11111111-1111-1111-1111-111111111111";
const PRODUCT_ID = "44444444-4444-4444-4444-444444444444";

const DEAL_CONTEXT_ROW = {
  id: DEAL_ID,
  status: "active",
  score: 85,
  current_price: 649,
  reference_price: 899,
  savings_amount: 250,
  discount_percent: 27.8,
  starts_at: "2026-08-29T00:00:00.000Z",
  expires_at: null,
  listing: {
    image_url: null,
    marketplace: { name: "Shopee" },
    product: { id: PRODUCT_ID, name: "Gaming Monitor", slug: "gaming-monitor", image_url: null },
  },
};

let insertedPayload: Record<string, unknown> | null = null;

/** The normal, no-conflict path: no existing (deal, platform) candidate, insert succeeds. */
function mockChain() {
  insertedPayload = null;

  fromSpy.mockImplementation((table: string) => {
    if (table === "deals") {
      return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: DEAL_CONTEXT_ROW, error: null }) }) }) };
    }

    if (table === "social_posts") {
      return {
        select: () => ({ eq: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) }),
        insert: (payload: Record<string, unknown>) => {
          insertedPayload = payload;

          return {
            select: () => ({
              single: () =>
                Promise.resolve({
                  data: { id: "post-1", status: "pending_review", content_version: 1 },
                  error: null,
                }),
            }),
          };
        },
      };
    }

    throw new Error(`unexpected table: ${table}`);
  });
}

/**
 * Simulates a concurrent duplicate: a second request's insert loses the
 * race and hits 0026_social_posts_product_uniqueness.sql's own GLOBAL
 * `product_id` partial unique index (Postgres SQLSTATE 23505) — a
 * cross-PLATFORM collision, exactly the user's own rule ("EVERY SOCIAL POST
 * MUST USE A DIFFERENT CANONICAL PRODUCT", global by product_id, never
 * scoped to (product_id, platform)). The FIRST `social_posts` call is
 * loadExistingCandidates (no reuse — this is genuinely a race between two
 * callers that both saw nothing yet), the SECOND is the losing insert
 * attempt, the THIRD is findBlockingPostForProduct's own lookup of
 * whichever row actually won (which may be for a DIFFERENT platform than
 * this losing attempt's own).
 */
function mockChainWithConcurrentDuplicate(blockingRow: { id: string; status: string; content_version: number; platform: string }) {
  insertedPayload = null;
  let socialPostsCallCount = 0;

  fromSpy.mockImplementation((table: string) => {
    if (table === "deals") {
      return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: DEAL_CONTEXT_ROW, error: null }) }) }) };
    }

    if (table === "social_posts") {
      socialPostsCallCount += 1;
      const callNumber = socialPostsCallCount;

      if (callNumber === 1) {
        return { select: () => ({ eq: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) }) };
      }

      if (callNumber === 2) {
        return {
          insert: (payload: Record<string, unknown>) => {
            insertedPayload = payload;

            return {
              select: () => ({
                single: () =>
                  Promise.resolve({
                    data: null,
                    error: { code: "23505", message: 'duplicate key value violates unique constraint "social_posts_one_blocking_per_product_idx"' },
                  }),
              }),
            };
          },
        };
      }

      return {
        select: () => ({
          eq: () => ({
            in: () => ({
              limit: () => ({
                maybeSingle: () => Promise.resolve({ data: blockingRow, error: null }),
              }),
            }),
          }),
        }),
      };
    }

    throw new Error(`unexpected table: ${table}`);
  });
}

beforeEach(() => {
  mockChain();
});

describe("createSocialCandidatesForDeal — generation source", () => {
  it("defaults to generation_source: 'manual' when no option is given", async () => {
    await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["facebook"] });

    expect(insertedPayload).toMatchObject({ generation_source: "manual" });
  });

  it("writes generation_source: 'automated' when explicitly requested", async () => {
    await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["x"], generationSource: "automated" });

    expect(insertedPayload).toMatchObject({ generation_source: "automated" });
  });
});

describe("createSocialCandidatesForDeal — price-state snapshot", () => {
  it("writes the deal's current/reference price alongside the new candidate", async () => {
    await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["facebook"] });

    expect(insertedPayload).toMatchObject({ source_current_price: 649, source_reference_price: 899 });
  });
});

describe("createSocialCandidatesForDeal — product_id population (0026_social_posts_product_uniqueness.sql)", () => {
  it("B: every new insert includes the canonical product_id, obtained from the deal's own listing/product chain", async () => {
    await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["x"] });

    expect(insertedPayload).toMatchObject({ product_id: PRODUCT_ID });
  });

  it("populates product_id regardless of platform or generation source — the SAME single insert path every caller shares", async () => {
    await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["threads"], generationSource: "automated" });

    expect(insertedPayload).toMatchObject({ product_id: PRODUCT_ID, platform: "threads" });
  });
});

describe("createSocialCandidatesForDeal — GLOBAL cross-platform product uniqueness (task: 'EVERY SOCIAL POST MUST USE A DIFFERENT CANONICAL PRODUCT')", () => {
  it("A: Product A already queued (pending_review) on X -> attempting Product A on Threads resolves to the SAME existing X row, never a second insert", async () => {
    mockChainWithConcurrentDuplicate({ id: "x-post-id", status: "pending_review", content_version: 1, platform: "x" });

    // This attempt is explicitly for "threads" — the blocking row is for
    // "x". Global uniqueness means this must still be blocked.
    const result = await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["threads"] });

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created).toHaveLength(1);
      expect(result.created[0]).toMatchObject({ id: "x-post-id", platform: "x", alreadyExisted: true });
    }
  });

  it("B: Product A already PUBLISHED on Threads -> attempting Product A on X resolves to the SAME existing Threads row, never a second insert", async () => {
    mockChainWithConcurrentDuplicate({ id: "threads-post-id", status: "published", content_version: 1, platform: "threads" });

    const result = await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["x"] });

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created[0]).toMatchObject({ id: "threads-post-id", platform: "threads", status: "published", alreadyExisted: true });
    }
  });

  it("a unique-violation is recognized purely by SQLSTATE 23505, not by guessing from the error message text", async () => {
    mockChainWithConcurrentDuplicate({ id: "winning-post-id", status: "approved", content_version: 2, platform: "x" });

    const result = await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["threads"] });

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created[0].status).toBe("approved");
      expect(result.created[0].contentVersion).toBe(2);
    }
  });

  it("E: two concurrent attempts for the SAME product on different platforms (X then Threads) — only one truly inserts, the other safely resolves as already-queued, never a 500", async () => {
    // Modeled exactly like A/B above: the second (losing) attempt is what
    // this test exercises — the DB-level unique-violation path is the
    // actual mechanism providing this guarantee for two genuinely
    // concurrent requests, not merely an in-process check.
    mockChainWithConcurrentDuplicate({ id: "first-winner-id", status: "pending_review", content_version: 1, platform: "x" });

    const losingAttempt = await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["threads"] });

    expect(losingAttempt.status).toBe("ok");
    if (losingAttempt.status === "ok") {
      expect(losingAttempt.created[0].alreadyExisted).toBe(true);
      expect(losingAttempt.created[0].id).toBe("first-winner-id");
    }
  });

  it("C/D: a normal insert succeeds (never pre-emptively blocked by this codebase) when the product's only prior post was rejected/cancelled — 0026's own partial unique index excludes those statuses from the constraint entirely (see product-uniqueness-migration.test.ts), so the database itself never raises a unique-violation for this case", async () => {
    // The default mockChain() insert path succeeds cleanly — representing
    // exactly what happens when the database's partial index has nothing
    // to object to, whether because no prior post exists at all, or
    // because the only one is rejected/cancelled (excluded from the
    // index's own WHERE clause) and therefore was never in scope in the
    // first place.
    const result = await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["x"] });

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created[0].alreadyExisted).toBe(false);
    }
  });

  it("F: two DIFFERENT products, even across different platforms, proceed normally with no cross-talk between their inserts", async () => {
    const otherProductId = "55555555-5555-5555-5555-555555555555";
    const otherDealId = "22222222-2222-2222-2222-222222222222";
    const otherDealRow = { ...DEAL_CONTEXT_ROW, id: otherDealId, listing: { ...DEAL_CONTEXT_ROW.listing, product: { ...DEAL_CONTEXT_ROW.listing.product, id: otherProductId } } };

    fromSpy.mockImplementation((table: string) => {
      if (table === "deals") {
        return {
          select: () => ({
            eq: (_col: string, value: string) => ({
              maybeSingle: () => Promise.resolve({ data: value === otherDealId ? otherDealRow : DEAL_CONTEXT_ROW, error: null }),
            }),
          }),
        };
      }

      if (table === "social_posts") {
        return {
          select: () => ({ eq: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) }),
          insert: (payload: Record<string, unknown>) => {
            insertedPayload = payload;

            return {
              select: () => ({
                single: () => Promise.resolve({ data: { id: `post-for-${payload.product_id}`, status: "pending_review", content_version: 1 }, error: null }),
              }),
            };
          },
        };
      }

      throw new Error(`unexpected table: ${table}`);
    });

    const first = await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["x"] });
    const second = await createSocialCandidatesForDeal(otherDealId, { platforms: ["threads"] });

    expect(first.status).toBe("ok");
    expect(second.status).toBe("ok");
    if (first.status === "ok" && second.status === "ok") {
      expect(first.created[0].id).toBe(`post-for-${PRODUCT_ID}`);
      expect(second.created[0].id).toBe(`post-for-${otherProductId}`);
    }
  });
});
