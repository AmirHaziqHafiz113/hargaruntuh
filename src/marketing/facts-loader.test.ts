import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));

import { dealRowToFacts, occupiedSlots, stockFrom } from "./facts-loader";
import { NOW, priorPost } from "./test-helpers";

const snapshot = {
  priceIntelligence: {
    version: 1, computedAt: NOW.toISOString(), referencePrice: 1199, referenceSource: "market_and_history", confidence: "HIGH", dealConfidence: "HIGH", safeForAutomatedActivation: true, unsafeReasons: [],
    currentPrice: 899, discountVsReferencePct: 25, historicalPosition: "new_90d_low", marketPosition: "below_market_median", marketMedian: 1099, marketLow: 1050, marketRetailerCount: 2, marketObservationCount: 3,
    newestObservationAgeDays: 1, median30d: null, median60d: null, median90d: null, historicalLow90d: null, officialRrp: null, history: { quality: "meaningful", sampleCount: 20, distinctDays: 20, spanDays: 60 },
    contributing: [], ignored: [], rejectedObservations: 0, reasons: [], explanation: { headline: "x", points: [] },
  },
};

const row = {
  id: "deal-1", status: "active", management_source: "automated", score: 80, current_price: "899", reference_price: "1199", starts_at: NOW.toISOString(), expires_at: null, created_at: NOW.toISOString(), reason: snapshot,
  listing: { id: "l1", stock_status: "in_stock", last_seen_at: NOW.toISOString(), image_url: null, affiliate_url: "https://aff", product_url: "https://p", marketplace: { name: "Shopee" }, merchant: { name: "Senheng" }, product: { id: "p1", name: "Sony WH-1000XM5", slug: "sony", brand: "Sony", image_url: "https://img", category: { name: "Audio" } } },
};

describe("facts loader (pure mapping)", () => {
  it("maps stored rows to facts, reading the Stage 11 snapshot and real clicks", () => {
    const facts = dealRowToFacts(row, new Map([["p1", 12]]))!;

    expect(facts).toMatchObject({ dealId: "deal-1", productId: "p1", brand: "Sony", category: "Audio", merchant: "Senheng", currentPrice: 899, referencePrice: 1199, stock: "in_stock", hasDestination: true, hasImage: true, clicks30d: 12 });
    expect(facts.intelligence).toMatchObject({ safeForAutomatedActivation: true, historyQuality: "meaningful", marketMedian: 1099 });
  });

  it("a deal without a snapshot has no intelligence (so it can never be promoted); an unlinked row is dropped", () => {
    expect(dealRowToFacts({ ...row, reason: {} }, new Map())!.intelligence).toBeNull();
    expect(dealRowToFacts({ ...row, listing: null }, new Map())).toBeNull();
  });

  it("stock vocabulary maps conservatively", () => {
    expect(stockFrom("in_stock")).toBe("in_stock");
    expect(stockFrom("out_of_stock")).toBe("out_of_stock");
    expect(stockFrom("low_stock")).toBe("low_stock");
    expect(stockFrom(null)).toBe("unknown");
    expect(stockFrom("weird")).toBe("unknown");
  });

  it("occupied slots include scheduled, suggested (unscheduled) and published times for that platform only", () => {
    const soon = new Date(NOW.getTime() + 3_600_000).toISOString();
    const slots = occupiedSlots([priorPost({ status: "scheduled", scheduledAt: soon }), priorPost({ status: "pending_review", suggestedAt: soon, platform: "x" }), priorPost({ platform: "threads", status: "scheduled", scheduledAt: soon })], "x", NOW);

    expect(slots).toEqual([soon, soon]);
  });
});
