import { describe, expect, it } from "vitest";

import { groupSocialPostsByCampaign } from "./campaign-grouping";
import type { AdminSocialPostRow } from "./types";

function post(overrides: Partial<AdminSocialPostRow> = {}): AdminSocialPostRow {
  return {
    id: "post-1",
    dealId: "deal-1",
    campaignId: "campaign-1",
    platform: "x",
    status: "pending_review",
    caption: "caption",
    destinationUrl: null,
    imageUrl: null,
    currentPrice: 100,
    referencePrice: 150,
    scheduledAt: null,
    publishedAt: null,
    contentVersion: 1,
    generationSource: "manual",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    productSlug: "product",
    productName: "Product",
    marketplaceName: "Shopee",
    marketplaceSlug: "shopee",
    dealScore: 80,
    dealStatus: "active",
    attemptCount: 0,
    publishNextAttemptAt: null,
    publishingStartedAt: null,
    isStalePublishing: false,
    externalPostId: null,
    externalPostUrl: null,
    publishErrorCode: null,
    lastError: null,
    ...overrides,
  };
}

describe("groupSocialPostsByCampaign", () => {
  it("A: groups two platform-delivery rows sharing the same campaignId into one group", () => {
    const rows = [post({ id: "post-x", campaignId: "campaign-1", platform: "x" }), post({ id: "post-threads", campaignId: "campaign-1", platform: "threads" })];

    const groups = groupSocialPostsByCampaign(rows);

    expect(groups).toHaveLength(1);
    expect(groups[0].campaignId).toBe("campaign-1");
    expect(groups[0].posts.map((p) => p.id)).toEqual(["post-x", "post-threads"]);
  });

  it("keeps two different campaigns as two separate groups", () => {
    const rows = [post({ id: "post-1", campaignId: "campaign-1" }), post({ id: "post-2", campaignId: "campaign-2" })];

    const groups = groupSocialPostsByCampaign(rows);

    expect(groups).toHaveLength(2);
  });

  it("never merges two null-campaignId rows (pre-campaign-model/manual posts) into the same group", () => {
    const rows = [post({ id: "manual-1", campaignId: null, dealId: null }), post({ id: "manual-2", campaignId: null, dealId: null })];

    const groups = groupSocialPostsByCampaign(rows);

    expect(groups).toHaveLength(2);
    expect(groups[0].posts).toHaveLength(1);
    expect(groups[1].posts).toHaveLength(1);
  });

  it("preserves the input's own relative ordering — never re-sorts", () => {
    const rows = [post({ id: "b", campaignId: "campaign-B" }), post({ id: "a", campaignId: "campaign-A" })];

    const groups = groupSocialPostsByCampaign(rows);

    expect(groups.map((g) => g.campaignId)).toEqual(["campaign-B", "campaign-A"]);
  });

  it("a campaign's rows stay grouped together even when interleaved with other campaigns/manual posts in the input", () => {
    const rows = [
      post({ id: "x-1", campaignId: "campaign-1", platform: "x" }),
      post({ id: "manual", campaignId: null }),
      post({ id: "threads-1", campaignId: "campaign-1", platform: "threads" }),
    ];

    const groups = groupSocialPostsByCampaign(rows);

    expect(groups).toHaveLength(2);
    expect(groups[0].campaignId).toBe("campaign-1");
    expect(groups[0].posts.map((p) => p.id)).toEqual(["x-1", "threads-1"]);
  });

  it("returns an empty array for no posts", () => {
    expect(groupSocialPostsByCampaign([])).toEqual([]);
  });

  it("E: legacy deal-backed rows (campaignId null, dealId present — pre-campaign-model, not a manual post) render as safe, individual one-row groups, never crashing or merging with an unrelated legacy row", () => {
    const rows = [
      post({ id: "legacy-x", campaignId: null, dealId: "legacy-deal-1", platform: "x" }),
      post({ id: "legacy-other-product", campaignId: null, dealId: "legacy-deal-2", platform: "x", productSlug: "other-product" }),
    ];

    expect(() => groupSocialPostsByCampaign(rows)).not.toThrow();

    const groups = groupSocialPostsByCampaign(rows);

    expect(groups).toHaveLength(2);
    expect(groups.every((g) => g.campaignId === null && g.posts.length === 1)).toBe(true);
  });
});
