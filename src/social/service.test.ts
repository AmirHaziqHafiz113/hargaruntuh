import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { createSocialCandidatesForDeal } from "./service";

const DEAL_ID = "11111111-1111-1111-1111-111111111111";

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
    product: { name: "Gaming Monitor", slug: "gaming-monitor", image_url: null },
  },
};

let insertedPayload: Record<string, unknown> | null = null;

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
