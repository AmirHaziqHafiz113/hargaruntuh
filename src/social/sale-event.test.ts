import { describe, expect, it } from "vitest";

import {
  buildSaleEventKey,
  evaluateSaleEventEligibility,
  MATERIAL_REPOST_PRICE_DROP_RATIO,
  SOCIAL_PRODUCT_COOLDOWN_DAYS,
  summarizeProductSaleHistory,
  type SocialPostHistoryRow,
} from "./sale-event";

describe("buildSaleEventKey", () => {
  it("is deterministic — the same product/deal/price always produces the same key (task section 9's own convergence requirement)", () => {
    expect(buildSaleEventKey("product-1", "deal-1", 99.9)).toBe(buildSaleEventKey("product-1", "deal-1", 99.9));
  });

  it("differs when the deal differs (a genuinely new deal row)", () => {
    expect(buildSaleEventKey("product-1", "deal-1", 99.9)).not.toBe(buildSaleEventKey("product-1", "deal-2", 99.9));
  });

  it("differs when the price differs", () => {
    expect(buildSaleEventKey("product-1", "deal-1", 99.9)).not.toBe(buildSaleEventKey("product-1", "deal-1", 89.9));
  });

  it("differs across products, even with the same deal/price coincidentally", () => {
    expect(buildSaleEventKey("product-1", "deal-1", 99.9)).not.toBe(buildSaleEventKey("product-2", "deal-1", 99.9));
  });

  it("rounds price to the cent — trivial floating-point noise never produces a different key", () => {
    expect(buildSaleEventKey("product-1", "deal-1", 99.900000001)).toBe(buildSaleEventKey("product-1", "deal-1", 99.9));
  });
});

describe("evaluateSaleEventEligibility — no prior campaign at all", () => {
  it("is eligible for a first-time campaign", () => {
    const verdict = evaluateSaleEventEligibility({
      hasBlockingCampaign: false,
      lastPublishedCampaign: null,
      candidateDealId: "deal-1",
      candidatePrice: 100,
      now: new Date("2026-01-01T00:00:00.000Z"),
    });

    expect(verdict.eligible).toBe(true);
  });
});

describe("evaluateSaleEventEligibility — a campaign is already in progress (D/E)", () => {
  it("D: is never eligible while ANY blocking-status campaign already exists for this product, regardless of cooldown/price", () => {
    const verdict = evaluateSaleEventEligibility({
      hasBlockingCampaign: true,
      lastPublishedCampaign: null,
      candidateDealId: "deal-1",
      candidatePrice: 100,
      now: new Date("2099-01-01T00:00:00.000Z"),
    });

    expect(verdict.eligible).toBe(false);
  });

  it("E: another listing of the same product surfacing does not change this — hasBlockingCampaign is a per-PRODUCT fact, never per-listing", () => {
    // The caller (queue-generation.ts) always computes hasBlockingCampaign
    // by productId alone, never by listing — this test documents that the
    // eligibility function itself has no listing-level concept to leak
    // through in the first place.
    const verdict = evaluateSaleEventEligibility({
      hasBlockingCampaign: true,
      lastPublishedCampaign: null,
      candidateDealId: "deal-from-a-different-listing",
      candidatePrice: 50,
      now: new Date("2026-01-01T00:00:00.000Z"),
    });

    expect(verdict.eligible).toBe(false);
  });
});

describe("evaluateSaleEventEligibility — cooldown (F)", () => {
  const lastPublished = { dealId: "deal-1", price: 100, publishedAt: "2026-01-01T00:00:00.000Z" };

  it("F: still blocked before the cooldown has elapsed, even with a big price drop", () => {
    const verdict = evaluateSaleEventEligibility({
      hasBlockingCampaign: false,
      lastPublishedCampaign: lastPublished,
      candidateDealId: "deal-1",
      candidatePrice: 50, // 50% off — well past the material threshold
      now: new Date("2026-01-03T00:00:00.000Z"), // only 2 days later
    });

    expect(verdict.eligible).toBe(false);
  });

  it("F: still blocked after the cooldown when the price is only trivially (2%) cheaper", () => {
    const verdict = evaluateSaleEventEligibility({
      hasBlockingCampaign: false,
      lastPublishedCampaign: lastPublished,
      candidateDealId: "deal-1",
      candidatePrice: 98, // 2% off
      now: new Date("2026-01-09T00:00:00.000Z"), // 8 days later, cooldown cleared
    });

    expect(verdict.eligible).toBe(false);
  });
});

describe("evaluateSaleEventEligibility — CASE B: materially cheaper, same deal (G)", () => {
  const lastPublished = { dealId: "deal-1", price: 100, publishedAt: "2026-01-01T00:00:00.000Z" };
  const AFTER_COOLDOWN = new Date("2026-01-09T00:00:00.000Z");

  it("G: eligible once price drops by exactly the material threshold (10%) after cooldown", () => {
    const verdict = evaluateSaleEventEligibility({
      hasBlockingCampaign: false,
      lastPublishedCampaign: lastPublished,
      candidateDealId: "deal-1",
      candidatePrice: 90,
      now: AFTER_COOLDOWN,
    });

    expect(verdict.eligible).toBe(true);
  });

  it("G: eligible when price drops well beyond the material threshold after cooldown", () => {
    const verdict = evaluateSaleEventEligibility({
      hasBlockingCampaign: false,
      lastPublishedCampaign: lastPublished,
      candidateDealId: "deal-1",
      candidatePrice: 70,
      now: AFTER_COOLDOWN,
    });

    expect(verdict.eligible).toBe(true);
  });

  it("just under the material threshold (9.99%) remains ineligible", () => {
    const verdict = evaluateSaleEventEligibility({
      hasBlockingCampaign: false,
      lastPublishedCampaign: lastPublished,
      candidateDealId: "deal-1",
      candidatePrice: 90.01,
      now: AFTER_COOLDOWN,
    });

    expect(verdict.eligible).toBe(false);
  });
});

describe("evaluateSaleEventEligibility — CASE A: new sale episode, different deal (H)", () => {
  it("H: eligible when a DIFFERENT deal is now the active one for this product and cooldown has passed, regardless of price direction", () => {
    const verdict = evaluateSaleEventEligibility({
      hasBlockingCampaign: false,
      lastPublishedCampaign: { dealId: "old-deal", price: 100, publishedAt: "2026-01-01T00:00:00.000Z" },
      candidateDealId: "new-deal",
      candidatePrice: 150, // even a HIGHER price is fine — it's a new episode entirely
      now: new Date("2026-01-09T00:00:00.000Z"),
    });

    expect(verdict.eligible).toBe(true);
  });

  it("a different deal but BEFORE cooldown has passed is still blocked", () => {
    const verdict = evaluateSaleEventEligibility({
      hasBlockingCampaign: false,
      lastPublishedCampaign: { dealId: "old-deal", price: 100, publishedAt: "2026-01-01T00:00:00.000Z" },
      candidateDealId: "new-deal",
      candidatePrice: 80,
      now: new Date("2026-01-02T00:00:00.000Z"),
    });

    expect(verdict.eligible).toBe(false);
  });
});

describe("evaluateSaleEventEligibility — constants match the recommended defaults", () => {
  it("cooldown is 7 days, material drop is 10%", () => {
    expect(SOCIAL_PRODUCT_COOLDOWN_DAYS).toBe(7);
    expect(MATERIAL_REPOST_PRICE_DROP_RATIO).toBe(0.1);
  });
});

describe("summarizeProductSaleHistory", () => {
  function row(overrides: Partial<SocialPostHistoryRow> = {}): SocialPostHistoryRow {
    return {
      productId: "product-1",
      dealId: "deal-1",
      campaignId: "campaign-1",
      status: "published",
      sourceCurrentPrice: 100,
      publishedAt: "2026-01-01T00:00:00.000Z",
      ...overrides,
    };
  }

  it("I: a product whose only campaign was rejected has no blocking campaign and no published history", () => {
    const summary = summarizeProductSaleHistory([row({ status: "rejected", publishedAt: null })]);

    expect(summary.get("product-1")).toEqual({ hasBlockingCampaign: false, lastPublishedCampaign: null });
  });

  it("I: a product whose only campaign was cancelled has no blocking campaign and no published history", () => {
    const summary = summarizeProductSaleHistory([row({ status: "cancelled", publishedAt: null })]);

    expect(summary.get("product-1")).toEqual({ hasBlockingCampaign: false, lastPublishedCampaign: null });
  });

  it("marks a product with a pending_review campaign as blocking", () => {
    const summary = summarizeProductSaleHistory([row({ status: "pending_review", publishedAt: null })]);

    expect(summary.get("product-1")?.hasBlockingCampaign).toBe(true);
  });

  it("marks a product with a failed campaign as blocking, matching existing app policy", () => {
    const summary = summarizeProductSaleHistory([row({ status: "failed", publishedAt: null })]);

    expect(summary.get("product-1")?.hasBlockingCampaign).toBe(true);
  });

  it("L: both platform delivery rows of the SAME campaign contribute to just ONE lastPublishedCampaign, using the earliest publishedAt as when it first went live", () => {
    const rows = [
      row({ campaignId: "campaign-1", status: "published", publishedAt: "2026-01-01T10:00:00.000Z" }),
      row({ campaignId: "campaign-1", status: "published", publishedAt: "2026-01-01T10:05:00.000Z" }),
    ];

    const summary = summarizeProductSaleHistory(rows);

    expect(summary.get("product-1")?.lastPublishedCampaign).toEqual({
      dealId: "deal-1",
      price: 100,
      publishedAt: "2026-01-01T10:00:00.000Z",
    });
  });

  it("picks the MOST RECENT campaign (by its own first-live moment) when a product has more than one published campaign in its history", () => {
    const rows = [
      row({ campaignId: "old-campaign", dealId: "old-deal", sourceCurrentPrice: 200, publishedAt: "2026-01-01T00:00:00.000Z" }),
      row({ campaignId: "new-campaign", dealId: "new-deal", sourceCurrentPrice: 150, publishedAt: "2026-02-01T00:00:00.000Z" }),
    ];

    const summary = summarizeProductSaleHistory(rows);

    expect(summary.get("product-1")?.lastPublishedCampaign).toMatchObject({ dealId: "new-deal", price: 150 });
  });

  it("a failed delivery in the SAME campaign as a published one still leaves the product blocked (failed remains a blocking status)", () => {
    const rows = [
      row({ campaignId: "campaign-1", status: "published", publishedAt: "2026-01-01T00:00:00.000Z" }),
      row({ campaignId: "campaign-1", status: "failed", publishedAt: null }),
    ];

    const summary = summarizeProductSaleHistory(rows);

    expect(summary.get("product-1")?.hasBlockingCampaign).toBe(true);
  });

  it("keeps different products' histories completely separate", () => {
    const rows = [row({ productId: "product-A" }), row({ productId: "product-B", status: "pending_review", publishedAt: null })];

    const summary = summarizeProductSaleHistory(rows);

    expect(summary.get("product-A")?.hasBlockingCampaign).toBe(false);
    expect(summary.get("product-B")?.hasBlockingCampaign).toBe(true);
  });

  it("A: a legacy published row with a null campaignId still becomes the product's lastPublishedCampaign — never dropped merely because campaignId is null", () => {
    const rows = [row({ campaignId: null, status: "published", dealId: "legacy-deal", sourceCurrentPrice: 100, publishedAt: "2026-09-06T00:00:00.000Z" })];

    const summary = summarizeProductSaleHistory(rows);

    expect(summary.get("product-1")).toEqual({
      hasBlockingCampaign: false,
      lastPublishedCampaign: { dealId: "legacy-deal", price: 100, publishedAt: "2026-09-06T00:00:00.000Z" },
    });
  });

  it("C: legacy X and Threads rows for the SAME deal (both campaignId null) are grouped into ONE campaign via the dealId fallback — never double-counted as two sale events", () => {
    const rows = [
      row({ campaignId: null, status: "published", dealId: "legacy-deal", sourceCurrentPrice: 100, publishedAt: "2026-08-01T10:00:00.000Z" }),
      row({ campaignId: null, status: "published", dealId: "legacy-deal", sourceCurrentPrice: 100, publishedAt: "2026-08-01T10:05:00.000Z" }),
    ];

    const summary = summarizeProductSaleHistory(rows);
    const productSummary = summary.get("product-1");

    // Exactly ONE lastPublishedCampaign entry — not an ambiguous/duplicated
    // pair — using the EARLIEST of the two as when it first went live,
    // same convention as a genuine (non-legacy) campaign's own rows.
    expect(productSummary?.lastPublishedCampaign).toEqual({ dealId: "legacy-deal", price: 100, publishedAt: "2026-08-01T10:00:00.000Z" });
  });
});

describe("evaluateSaleEventEligibility — legacy published history (backward-compatibility audit, B/D)", () => {
  it("A/B: a legacy product published 3 days ago is still blocked today — participates in the same 7-day cooldown as a campaign-model row", () => {
    const legacyLastPublished = { dealId: "legacy-deal", price: 100, publishedAt: "2026-09-06T00:00:00.000Z" };

    const verdict = evaluateSaleEventEligibility({
      hasBlockingCampaign: false,
      lastPublishedCampaign: legacyLastPublished,
      candidateDealId: "legacy-deal",
      candidatePrice: 90,
      now: new Date("2026-09-09T00:00:00.000Z"),
    });

    expect(verdict.eligible).toBe(false);
  });

  it("B: a legacy product published 20 days ago, same deal, no materially better price, is still blocked", () => {
    const legacyLastPublished = { dealId: "legacy-deal", price: 100, publishedAt: "2026-08-20T00:00:00.000Z" };

    const verdict = evaluateSaleEventEligibility({
      hasBlockingCampaign: false,
      lastPublishedCampaign: legacyLastPublished,
      candidateDealId: "legacy-deal",
      candidatePrice: 95, // only 5% cheaper — short of the 10% material threshold
      now: new Date("2026-09-09T00:00:00.000Z"),
    });

    expect(verdict.eligible).toBe(false);
  });

  it("D: a legacy product published 20 days ago becomes eligible once a genuinely NEW qualifying sale (a different deal) appears, past cooldown — CASE A applies identically to legacy history", () => {
    const legacyLastPublished = { dealId: "legacy-deal", price: 100, publishedAt: "2026-08-20T00:00:00.000Z" };

    const verdict = evaluateSaleEventEligibility({
      hasBlockingCampaign: false,
      lastPublishedCampaign: legacyLastPublished,
      candidateDealId: "new-deal",
      candidatePrice: 120,
      now: new Date("2026-09-09T00:00:00.000Z"),
    });

    expect(verdict.eligible).toBe(true);
  });

  it("D: a legacy product published 20 days ago becomes eligible on the SAME deal once the price is materially (>=10%) lower — CASE B applies identically to legacy history", () => {
    const legacyLastPublished = { dealId: "legacy-deal", price: 100, publishedAt: "2026-08-20T00:00:00.000Z" };

    const verdict = evaluateSaleEventEligibility({
      hasBlockingCampaign: false,
      lastPublishedCampaign: legacyLastPublished,
      candidateDealId: "legacy-deal",
      candidatePrice: 89,
      now: new Date("2026-09-09T00:00:00.000Z"),
    });

    expect(verdict.eligible).toBe(true);
  });
});
