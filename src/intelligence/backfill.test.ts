import { describe, expect, it, vi } from "vitest";

import { createFakeIntelligenceRepo } from "@/test-support/intelligence-fake-repo";

import { backfillObservationsFromDeals, rowsFromDeal } from "./backfill";
import type { BackfillDeal } from "./refresh-repository";
import { NOW } from "./test-helpers";

const identity = { brand: "razer", model: "barracuda x", variant: null };
const deal = (overrides: Partial<BackfillDeal> = {}): BackfillDeal => ({
  dealId: "d1",
  productId: "p1",
  listingTitle: "Razer Barracuda X Wireless Gaming Headset",
  observations: [
    { merchantName: "Known", price: 280, url: "https://known.my/p", observedAt: NOW.toISOString(), identityConfidence: "HIGH", productTitle: "Razer Barracuda X Wireless Gaming Headset" },
    { merchantName: "Unknown", price: 270, url: "https://unknown.example/p", observedAt: NOW.toISOString(), identityConfidence: "HIGH", productTitle: "Razer Barracuda X Wireless Gaming Headset" },
  ],
  ...overrides,
});

describe("rowsFromDeal — existing deal evidence becomes persisted observations (no retailer call)", () => {
  it("known retailer hosts become ESTABLISHED (usable), unknown ones LOW (context only); provenance marks the backfill", () => {
    const rows = rowsFromDeal(deal(), identity, new Set(["known.my"]), NOW);

    expect(rows.find((row) => row.hostname === "known.my")).toMatchObject({ source_type: "ESTABLISHED_RETAILER", evidence_quality: "MEDIUM", evidence_source: "existing_deal_backfill", product_id: "p1" });
    expect(rows.find((row) => row.hostname === "unknown.example")).toMatchObject({ source_type: "VERIFIED_UNKNOWN_RETAILER", evidence_quality: "LOW" });
  });

  it("no confident identity -> nothing written; a mismatched variant is dropped", () => {
    expect(rowsFromDeal(deal(), { brand: null, model: null, variant: null }, new Set(), NOW)).toEqual([]);

    const mismatch = deal({ listingTitle: "Anker 10000mAh Power Bank", observations: [{ merchantName: "X", price: 100, url: "https://x.my/p", observedAt: NOW.toISOString(), identityConfidence: "HIGH", productTitle: "Anker 20000mAh Power Bank" }] });

    expect(rowsFromDeal(mismatch, { brand: "anker", model: "powercore", variant: null }, new Set(["x.my"]), NOW)).toEqual([]);
  });

  it("stale observations keep their real age: they are stored but already LOW", () => {
    const old = deal({ observations: [{ merchantName: "Known", price: 280, url: "https://known.my/p", observedAt: "2026-01-01T00:00:00.000Z", identityConfidence: "HIGH", productTitle: "Razer Barracuda X Wireless Gaming Headset" }] });

    expect(rowsFromDeal(old, identity, new Set(["known.my"]), NOW)[0].evidence_quality).toBe("LOW");
  });
});

describe("backfillObservationsFromDeals", () => {
  const refreshRepo = (deals: BackfillDeal[]) =>
    ({ loadBackfillDeals: vi.fn(async () => deals), loadKnownRetailerHostnames: vi.fn(async () => new Set(["known.my"])) }) as unknown as typeof import("./refresh-repository");

  it("writes once, marks products, and is IDEMPOTENT: a second run does nothing for already-backfilled products", async () => {
    const repo = createFakeIntelligenceRepo();
    const deps = { repo, refreshRepo: refreshRepo([deal()]), extractIdentity: () => identity, now: NOW };

    const first = await backfillObservationsFromDeals(deps);
    const second = await backfillObservationsFromDeals(deps);

    expect(first).toEqual({ dealsExamined: 1, rowsWritten: 2 });
    expect(second).toEqual({ dealsExamined: 0, rowsWritten: 0 });
    expect(repo.state.rows).toHaveLength(2);
    expect(repo.state.backfilled).toEqual(["p1"]);
  });

  it("a failed write leaves products unmarked so the next run retries", async () => {
    const repo = createFakeIntelligenceRepo();

    repo.state.unavailable = true;

    // loadStates returns null when unavailable -> nothing happens, nothing is marked
    expect(await backfillObservationsFromDeals({ repo, refreshRepo: refreshRepo([deal()]), extractIdentity: () => identity, now: NOW })).toEqual({ dealsExamined: 0, rowsWritten: 0 });
    expect(repo.state.backfilled).toEqual([]);
  });
});
