import { describe, expect, it } from "vitest";

import { attributeAll, looksLikeCampaignId } from "./attribution/graph";
import { buildQualityReport } from "./quality/diagnostics";
import { click, daysAgo, listing, makeInput, post, selection, uuid } from "./test-helpers";

const run = (overrides: Parameters<typeof makeInput>[0]) => attributeAll(makeInput(overrides));

describe("attribution graph", () => {
  it("full attribution: campaign + source -> published post -> deal -> product -> listing -> marketplace (-> discovery selection)", () => {
    const [entry] = run({
      clicks: [click(1, { dealId: "d1", productId: "p1", campaign: uuid(1), source: "x", clickedAt: daysAgo(8) })],
      posts: [post("P1")],
      selections: [selection("s1", ["l1"])],
    });

    expect(entry.quality).toBe("FULL");
    expect(entry.post?.id).toBe("P1");
    expect(entry.deal?.id).toBe("d1");
    expect(entry.listing?.productName).toBe("Product 1");
    expect(entry.selection?.keyword).toBe("kw s1");
    expect(entry.flags).toEqual([]);
  });

  it("partial: a deal link without any post", () => {
    const [entry] = run({ clicks: [click(1, { dealId: "d1", productId: "p1" })] });

    expect(entry.quality).toBe("PARTIAL");
    expect(entry.post).toBeNull();
  });

  it("minimal: only the listing resolves (no deal, no post) — nothing is fabricated", () => {
    const [entry] = run({ clicks: [click(1)] });

    expect(entry.quality).toBe("MINIMAL");
    expect(entry.deal).toBeNull();
    expect(entry.flags).toContain("missing_deal_link");
  });

  it("unattributed: the listing cannot be resolved at all; a lookup cap is MINIMAL (details not loaded), not unattributed", () => {
    expect(run({ clicks: [click(1, { listingId: "ghost" })] })[0].quality).toBe("UNATTRIBUTED");
    expect(run({ clicks: [click(1, { listingId: "ghost" })], listingsNotLoaded: new Set(["ghost"]) })[0]).toMatchObject({ quality: "MINIMAL", flags: expect.arrayContaining(["details_not_loaded"]) });
  });

  it("orphan campaign: a post-style campaign id with no matching post is flagged, never invented; placement tokens are not orphans", () => {
    const [orphan, placement] = run({ clicks: [click(1, { dealId: "d1", productId: "p1", campaign: uuid(99) }), click(2, { campaign: "homepage-trending" })] });

    expect(orphan.flags).toContain("orphan_campaign");
    expect(orphan.post).toBeNull();
    expect(placement.flags).not.toContain("orphan_campaign");
    expect(looksLikeCampaignId("homepage-trending")).toBe(false);
  });

  it("ambiguous: one campaign id pointing at posts of different deals is not guessed", () => {
    const [entry] = run({ clicks: [click(1, { dealId: "d1", campaign: uuid(1), source: "x" })], posts: [post("A", { dealId: "d1" }), post("B", { dealId: "d2" })] });

    expect(entry.post).toBeNull();
    expect(entry.flags).toContain("ambiguous_post");
  });

  it("the click source selects the platform's post; without a source across platforms it is ambiguous", () => {
    const posts = [post("X", { platform: "x" }), post("T", { platform: "threads" })];

    expect(run({ clicks: [click(1, { campaign: uuid(1), source: "threads", dealId: "d1" })], posts })[0].post?.id).toBe("T");
    expect(run({ clicks: [click(1, { campaign: uuid(1), dealId: "d1" })], posts })[0].flags).toContain("ambiguous_post");
  });

  it("several content versions on one platform: the latest already published at click time is chosen, and says so", () => {
    const posts = [post("old", { publishedAt: daysAgo(9) }), post("new", { publishedAt: daysAgo(6) }), post("future", { publishedAt: daysAgo(1) })];
    const [entry] = run({ clicks: [click(1, { campaign: uuid(1), source: "x", dealId: "d1", clickedAt: daysAgo(5) })], posts });

    expect(entry.post?.id).toBe("new");
    expect(entry.flags).toContain("post_version_chosen");
  });

  it("a deal can be inferred from the post, and is flagged as inferred", () => {
    const [entry] = run({ clicks: [click(1, { campaign: uuid(1), source: "x", productId: "p1" })], posts: [post("P1")] });

    expect(entry.deal?.id).toBe("d1");
    expect(entry.flags).toContain("deal_inferred_from_post");
  });

  it("ambiguous listing/product relationship: several listings of one product and no deal link", () => {
    const [entry] = run({ clicks: [click(1, { listingId: "l1" })], listings: new Map([["l1", listing(1)], ["l1b", listing(2, { productId: "p1" })]]) });

    expect(entry.flags).toContain("ambiguous_listing_relationship");
  });

  it("impossible ordering and clicks on unpublished posts are flagged and counted by the quality report", () => {
    const input = makeInput({
      clicks: [click(1, { dealId: "d1", campaign: uuid(1), source: "x", clickedAt: daysAgo(10) }), click(2, { dealId: "d1", campaign: uuid(2), source: "x", clickedAt: daysAgo(1) })],
      posts: [post("P1", { publishedAt: daysAgo(9) }), post("P2", { campaignId: uuid(2), status: "pending_review", publishedAt: null })],
    });
    const attributed = attributeAll(input);

    expect(attributed[0].flags).toContain("click_before_publish");
    expect(attributed[1].flags).toContain("click_on_unpublished_post");
    expect(buildQualityReport(input, attributed).impossibleOrdering).toBe(1);
  });

  it("quality report: counts per quality, orphan %, post-side and discovery-side problems, readiness status", () => {
    const clicks = Array.from({ length: 30 }, (_, i) => click(i + 1, { dealId: "d1", productId: "p1" }));
    const healthy = makeInput({ clicks });
    const report = buildQualityReport(healthy, attributeAll(healthy));

    expect(report.byQuality.PARTIAL).toBe(30);
    expect(report.status).toBe("HEALTHY");
    expect(buildQualityReport(makeInput({ clicks: clicks.slice(0, 5) }), attributeAll(makeInput({ clicks: clicks.slice(0, 5) }))).status).toBe("INSUFFICIENT_DATA");

    const broken = makeInput({
      clicks: Array.from({ length: 30 }, (_, i) => click(i + 1, { listingId: "ghost" })),
      posts: [post("P", { status: "published", publishedAt: null, dealId: "gone" })],
      selections: [selection("s", [], { importRunId: null })],
    });
    const brokenReport = buildQualityReport(broken, attributeAll(broken));

    expect(brokenReport.status).toBe("DEGRADED");
    expect(brokenReport.posts).toMatchObject({ publishedWithoutTimestamp: 1, postsReferencingMissingDeal: 1 });
    expect(brokenReport.discovery).toEqual({ selectionsWithoutImportRun: 1, selectionsWithoutListings: 1 });
    expect(brokenReport.flagCounts.listing_not_found).toBe(30);
  });
});
