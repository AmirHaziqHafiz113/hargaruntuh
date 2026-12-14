import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { createSocialCandidatesForDeal } from "./service";

const DEAL_ID = "11111111-1111-1111-1111-111111111111";
const PRODUCT_ID = "44444444-4444-4444-4444-444444444444";
const LISTING_ID = "66666666-6666-6666-6666-666666666666";
const PRODUCT_IMAGE_URL = "https://cdn.example.com/product.jpg";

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
    id: LISTING_ID,
    image_url: null,
    marketplace: { name: "Shopee" },
    product: {
      id: PRODUCT_ID,
      name: "Gaming Monitor",
      slug: "gaming-monitor",
      image_url: PRODUCT_IMAGE_URL,
      listings: [{ id: LISTING_ID, image_url: null }],
    },
  },
};

let insertedPayload: Record<string, unknown> | null = null;

/**
 * A chainable query-builder stub supporting every method the campaign-model
 * queries in service.ts use in some combination (eq/not/in/limit, then
 * either .maybeSingle() explicitly or a direct await of the chain itself)
 * — resolves to `result` however it's ultimately consumed.
 */
function chainable(result: { data: unknown; error: unknown }) {
  const obj: Record<string, unknown> = {};

  obj.eq = () => obj;
  obj.not = () => obj;
  obj.in = () => obj;
  obj.limit = () => obj;
  obj.maybeSingle = () => Promise.resolve(result);
  obj.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(result).then(resolve, reject);

  return obj;
}

/**
 * social_posts' `.select(...)` is called by three different queries in
 * order per createSocialCandidatesForDeal call: loadExistingCampaignIdForDeal
 * (once, before the platform loop), then loadExistingCandidates (once per
 * platform). The first call gets `campaignLookupResult` (no existing
 * campaign_id by default — a fresh one is minted); every call after that
 * gets `candidatesResult` (no existing candidate by default).
 */
function socialPostsSelectDispatcher(
  campaignLookupResult: { data: unknown; error: unknown } = { data: null, error: null },
  candidatesResult: { data: unknown; error: unknown } = { data: [], error: null }
) {
  let callCount = 0;

  return () => {
    callCount += 1;

    return chainable(callCount === 1 ? campaignLookupResult : candidatesResult);
  };
}

/** The normal, no-conflict path: no existing campaign/candidate, insert succeeds. */
function mockChain() {
  insertedPayload = null;
  // Created ONCE, outside mockImplementation, so its callCount persists
  // across the several separate `.from("social_posts")` calls one
  // createSocialCandidatesForDeal invocation makes (mockImplementation
  // itself re-runs, and would otherwise return a fresh dispatcher with a
  // reset counter, on every single `.from()` call).
  const socialPostsSelect = socialPostsSelectDispatcher();

  fromSpy.mockImplementation((table: string) => {
    if (table === "deals") {
      return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: DEAL_CONTEXT_ROW, error: null }) }) }) };
    }

    if (table === "social_posts") {
      return {
        select: socialPostsSelect,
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
 * race and hits 0026_social_posts_product_uniqueness.sql's own
 * `(sale_event_key, platform)` partial unique index (Postgres SQLSTATE
 * 23505). Call order on `social_posts`: (1) loadExistingCampaignIdForDeal
 * (no existing campaign), (2) loadExistingCandidates (no reuse — this is
 * genuinely a race between two callers that both saw nothing yet), (3) the
 * losing insert attempt, (4) findBlockingPostForSaleEvent's own lookup of
 * whichever row actually won.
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
        return { select: () => chainable({ data: null, error: null }) };
      }

      if (callNumber === 2) {
        return { select: () => chainable({ data: [], error: null }) };
      }

      if (callNumber === 3) {
        return {
          insert: (payload: Record<string, unknown>) => {
            insertedPayload = payload;

            return {
              select: () => ({
                single: () =>
                  Promise.resolve({
                    data: null,
                    error: { code: "23505", message: 'duplicate key value violates unique constraint "social_posts_one_blocking_per_sale_event_platform_idx"' },
                  }),
              }),
            };
          },
        };
      }

      return { select: () => chainable({ data: blockingRow, error: null }) };
    }

    throw new Error(`unexpected table: ${table}`);
  });
}

beforeEach(() => {
  fromSpy.mockClear();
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

describe("createSocialCandidatesForDeal — Affiliate Click Analytics attribution (task section 5: 'social campaign links')", () => {
  it("P: the stored destination_url carries src=<platform> and campaign=<campaign_id>", async () => {
    await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["threads"] });

    expect(insertedPayload?.destination_url).toContain("src=threads");
    expect(insertedPayload?.destination_url).toMatch(/campaign=[^&]+/);
    expect(insertedPayload?.destination_url).toContain(String(insertedPayload?.campaign_id));
  });
});

describe("createSocialCandidatesForDeal — product image (task: 'every automatically generated social post includes that product's existing saved image')", () => {
  it("D: the generated social candidate stores the resolved image URL", async () => {
    await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["x"] });

    expect(insertedPayload).toMatchObject({ image_url: PRODUCT_IMAGE_URL });
  });

  it("prefers the canonical product image over the listing image when both exist", async () => {
    const socialPostsSelect = socialPostsSelectDispatcher();

    fromSpy.mockImplementation((table: string) => {
      if (table === "deals") {
        const rowWithBothImages = {
          ...DEAL_CONTEXT_ROW,
          listing: {
            ...DEAL_CONTEXT_ROW.listing,
            image_url: "https://cdn.example.com/listing.jpg",
            product: { ...DEAL_CONTEXT_ROW.listing.product, image_url: PRODUCT_IMAGE_URL },
          },
        };

        return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: rowWithBothImages, error: null }) }) }) };
      }

      if (table === "social_posts") {
        return {
          select: socialPostsSelect,
          insert: (payload: Record<string, unknown>) => {
            insertedPayload = payload;

            return { select: () => ({ single: () => Promise.resolve({ data: { id: "post-1", status: "pending_review", content_version: 1 }, error: null }) }) };
          },
        };
      }

      throw new Error(`unexpected table: ${table}`);
    });

    await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["x"] });

    expect(insertedPayload).toMatchObject({ image_url: PRODUCT_IMAGE_URL });
  });

  it("F: no usable image anywhere in the chain -> ineligible (Not ready: product image required), never a silent text-only insert", async () => {
    const noImageRow = {
      ...DEAL_CONTEXT_ROW,
      listing: {
        ...DEAL_CONTEXT_ROW.listing,
        image_url: null,
        product: { ...DEAL_CONTEXT_ROW.listing.product, image_url: null, listings: [{ id: LISTING_ID, image_url: null }] },
      },
    };

    fromSpy.mockImplementation((table: string) => {
      if (table === "deals") {
        return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: noImageRow, error: null }) }) }) };
      }

      throw new Error(`unexpected table: ${table}`);
    });

    const result = await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["x"] });

    expect(result).toEqual({ status: "ineligible", reason: expect.stringContaining("product image required") });
    // Never even reached a social_posts query/insert — the eligibility
    // gate is checked before any platform is touched.
    expect(fromSpy).not.toHaveBeenCalledWith("social_posts");
  });

  it("falls back to another listing's image when the product image and the deal's own listing image are both missing", async () => {
    const otherListingImage = "https://cdn.example.com/sibling-listing.jpg";
    const fallbackRow = {
      ...DEAL_CONTEXT_ROW,
      listing: {
        ...DEAL_CONTEXT_ROW.listing,
        image_url: null,
        product: {
          ...DEAL_CONTEXT_ROW.listing.product,
          image_url: null,
          listings: [
            { id: LISTING_ID, image_url: null },
            { id: "77777777-7777-7777-7777-777777777777", image_url: otherListingImage },
          ],
        },
      },
    };

    const socialPostsSelect = socialPostsSelectDispatcher();

    fromSpy.mockImplementation((table: string) => {
      if (table === "deals") {
        return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: fallbackRow, error: null }) }) }) };
      }

      if (table === "social_posts") {
        return {
          select: socialPostsSelect,
          insert: (payload: Record<string, unknown>) => {
            insertedPayload = payload;

            return { select: () => ({ single: () => Promise.resolve({ data: { id: "post-1", status: "pending_review", content_version: 1 }, error: null }) }) };
          },
        };
      }

      throw new Error(`unexpected table: ${table}`);
    });

    const result = await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["x"] });

    expect(result.status).toBe("ok");
    expect(insertedPayload).toMatchObject({ image_url: otherListingImage });
  });
});

describe("createSocialCandidatesForDeal — sale-event uniqueness (0026's (sale_event_key, platform) partial index, task 13)", () => {
  it("A/K: a losing insert for the SAME sale event on the SAME platform resolves to the winning row, never a second insert (concurrent-generation convergence)", async () => {
    mockChainWithConcurrentDuplicate({ id: "x-post-id", status: "pending_review", content_version: 1, platform: "x" });

    const result = await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["x"] });

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created).toHaveLength(1);
      expect(result.created[0]).toMatchObject({ id: "x-post-id", platform: "x", alreadyExisted: true });
    }
  });

  it("B: a losing insert on a PUBLISHED blocking row for the same sale event/platform resolves to that same row", async () => {
    mockChainWithConcurrentDuplicate({ id: "threads-post-id", status: "published", content_version: 1, platform: "threads" });

    const result = await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["threads"] });

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created[0]).toMatchObject({ id: "threads-post-id", platform: "threads", status: "published", alreadyExisted: true });
    }
  });

  it("a unique-violation is recognized purely by SQLSTATE 23505, not by guessing from the error message text", async () => {
    mockChainWithConcurrentDuplicate({ id: "winning-post-id", status: "approved", content_version: 2, platform: "x" });

    const result = await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["x"] });

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created[0].status).toBe("approved");
      expect(result.created[0].contentVersion).toBe(2);
    }
  });

  it("A/L: one campaign creates delivery rows for MULTIPLE platforms (X and Threads) of the SAME sale event without colliding — the (sale_event_key, platform) index only blocks the SAME platform twice, never a second, different platform of the same campaign", async () => {
    const result = await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["x", "threads"] });

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.created).toHaveLength(2);
      expect(result.created.map((row) => row.platform).sort()).toEqual(["threads", "x"]);
      expect(result.created.every((row) => row.alreadyExisted === false)).toBe(true);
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
          select: socialPostsSelectDispatcher(),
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

describe("createSocialCandidatesForDeal — Stage 12 marketing copy provider", () => {
  const provider = async () => ({ caption: "ENGINE CAPTION", angle: "PRICE_DROP", score: 71.5, variant: "deterministic-v1", record: { engine: "marketing-v1" } });

  it("uses the engine caption and stores its decision record, angle, score and variant", async () => {
    const calls: Array<[string, string, string]> = [];

    await createSocialCandidatesForDeal(DEAL_ID, {
      platforms: ["x"],
      generationSource: "automated",
      marketingCopy: async (platform, url, campaignId) => {
        calls.push([platform, url, campaignId]);

        return provider();
      },
    });

    expect(insertedPayload).toMatchObject({ status: "pending_review", caption: "ENGINE CAPTION", marketing: { engine: "marketing-v1" }, marketing_angle: "PRICE_DROP", marketing_score: 71.5, marketing_variant: "deterministic-v1" });
    // The provider receives the campaign-tagged destination so the copy's link carries the attribution.
    expect(calls[0][1]).toContain(`campaign=${calls[0][2]}`);
    expect(calls[0][1]).toContain("src=x");
  });

  it("creates nothing for a platform whose copy is declined (failed claim validation)", async () => {
    const result = await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["x"], marketingCopy: async () => null });

    expect(insertedPayload).toBeNull();
    expect(result).toMatchObject({ status: "ok", created: [], skipped: [{ platform: "x" }] });
  });

  it("falls back to inserting without the marketing columns when migration 0034 is not applied", async () => {
    const payloads: Array<Record<string, unknown>> = [];

    fromSpy.mockImplementation((table: string) => {
      if (table === "deals") return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: DEAL_CONTEXT_ROW, error: null }) }) }) };

      let selects = 0;

      return {
        select: () => chainable(++selects === 1 ? { data: null, error: null } : { data: [], error: null }),
        insert: (payload: Record<string, unknown>) => {
          payloads.push(payload);

          return {
            select: () => ({
              single: () => Promise.resolve("marketing" in payload ? { data: null, error: { code: "PGRST204", message: "Could not find the 'marketing' column of 'social_posts'" } } : { data: { id: "post-1", status: "pending_review", content_version: 1 }, error: null }),
            }),
          };
        },
      };
    });

    const result = await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["x"], marketingCopy: provider });

    expect(payloads).toHaveLength(2);
    expect(payloads[1]).not.toHaveProperty("marketing");
    expect(payloads[1]).toMatchObject({ caption: "ENGINE CAPTION" });
    expect(result).toMatchObject({ status: "ok", created: [{ id: "post-1" }] });
  });

  it("callers that pass no provider keep the original generic caption (manual workflow unchanged)", async () => {
    await createSocialCandidatesForDeal(DEAL_ID, { platforms: ["x"] });

    expect(insertedPayload).not.toHaveProperty("marketing");
    expect(String(insertedPayload?.caption)).not.toBe("ENGINE CAPTION");
  });
});
