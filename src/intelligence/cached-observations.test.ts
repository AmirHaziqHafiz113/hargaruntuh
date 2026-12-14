import { describe, expect, it, vi } from "vitest";

import { createFakeIntelligenceRepo, storedObservation } from "@/test-support/intelligence-fake-repo";
import type { MarketPriceObservation, MarketPriceQuery } from "@/shopee/market/types";

import { fetchCachedMarketObservations, persistAcceptedObservations, selectUsableStoredObservations } from "./cached-observations";
import { buildQueryKey } from "./query-key";
import { daysAgo, NOW } from "./test-helpers";

const QUERY: MarketPriceQuery = { brand: "razer", model: "barracuda x", variant: null, shopeeTitle: "Razer Barracuda X Wireless Gaming Headset" };
const KEY = buildQueryKey(QUERY)!;
const live = (host: string, price: number, overrides: Partial<MarketPriceObservation> = {}): MarketPriceObservation => ({
  merchantName: host,
  productTitle: QUERY.shopeeTitle ?? null,
  price,
  url: `https://${host}/p`,
  availability: "in_stock",
  sourceType: "ESTABLISHED_RETAILER",
  observedAt: NOW.toISOString(),
  identityConfidence: "HIGH",
  ...overrides,
});

describe("query key", () => {
  it("needs a confident brand AND model; normalises case/punctuation; similar != same", () => {
    expect(buildQueryKey({ brand: "Razer", model: "Barracuda-X", variant: "Black" })).toBe("razer|barracuda x|black");
    expect(buildQueryKey({ brand: "Razer", model: null })).toBeNull();
    expect(buildQueryKey({ brand: null, model: "x" })).toBeNull();
  });
});

describe("selectUsableStoredObservations", () => {
  const stored = (overrides: Parameters<typeof storedObservation>[0]) => storedObservation({ ...overrides, queryKey: KEY });

  it("returns only fresh, variant-safe, HIGH/MEDIUM-quality observations", () => {
    const usable = selectUsableStoredObservations(
      [
        stored({ hostname: "a.my", price: 280, observedAt: daysAgo(2) }),
        stored({ hostname: "old.my", price: 270, observedAt: daysAgo(40) }), // stale
        stored({ hostname: "mkt.example", price: 100, sourceType: "MARKETPLACE" }), // LOW
        stored({ hostname: "spec.my", price: 60, productTitle: "Razer Barracuda X 2TB Wireless Gaming Headset" }), // a spec only ONE side states = ambiguous variant = LOW
      ],
      QUERY,
      NOW
    );

    expect(usable.map((observation) => observation.url)).toEqual(["https://a.my/p"]);
  });

  it("re-checks the variant against THIS candidate: a stored 20000mAh price never leaks into a 10000mAh query", () => {
    const power = { brand: "anker", model: "powercore", variant: null, shopeeTitle: "Anker PowerCore 10000mAh Power Bank" } satisfies MarketPriceQuery;
    const usable = selectUsableStoredObservations([storedObservation({ queryKey: buildQueryKey(power)!, hostname: "a.my", price: 190, productTitle: "Anker PowerCore 20000mAh Power Bank" })], power, NOW);

    expect(usable).toEqual([]);
  });

  it("an observation with no stored title cannot prove its variant: LOW, so excluded", () => {
    expect(selectUsableStoredObservations([stored({ hostname: "a.my", price: 280, productTitle: null })], QUERY, NOW)).toEqual([]);
  });
});

describe("fetchCachedMarketObservations (the bounded provider's cached-evidence seam)", () => {
  it("merges existing Cheapskit data with stored observations, de-duplicated by URL — one stored-observation read", async () => {
    const repo = createFakeIntelligenceRepo({ observations: [storedObservation({ queryKey: KEY, hostname: "a.my", price: 280 }), storedObservation({ queryKey: KEY, hostname: "b.my", price: 290 })] });
    const existing = vi.fn(async () => ({ observations: [live("b.my", 291)] }));

    const result = await fetchCachedMarketObservations(QUERY, { repo, existing, now: NOW });

    expect(result.observations.map((observation) => observation.url).sort()).toEqual(["https://a.my/p", "https://b.my/p"]);
    expect(repo.state.reads).toBe(1);
  });

  it("no identity key -> no stored read at all", async () => {
    const repo = createFakeIntelligenceRepo();

    await fetchCachedMarketObservations({ brand: null, model: null }, { repo, existing: async () => ({ observations: [] }), now: NOW });

    expect(repo.state.reads).toBe(0);
  });

  it("an unavailable store degrades to the existing-data evidence (no throw)", async () => {
    const repo = createFakeIntelligenceRepo();

    repo.state.unavailable = true;

    const result = await fetchCachedMarketObservations(QUERY, { repo, existing: async () => ({ observations: [live("x.my", 200)] }), now: NOW });

    expect(result.observations).toHaveLength(1);
  });
});

describe("persistAcceptedObservations", () => {
  it("stores retailer observations with provenance, quality, variant safety and expiry — in ONE upsert", async () => {
    const repo = createFakeIntelligenceRepo();

    expect(await persistAcceptedObservations(QUERY, [live("a.my", 280), live("b.my", 290)], { productId: "prod-1" }, { repo, now: NOW })).toBe(true);
    expect(repo.state.upserts).toBe(1);
    expect(repo.state.rows).toHaveLength(2);
    expect(repo.state.rows[0]).toMatchObject({ query_key: KEY, product_id: "prod-1", hostname: "a.my", evidence_quality: "MEDIUM", variant_safety: "likely_same_variant", evidence_source: "retail_acquisition" });
    expect(Date.parse(repo.state.rows[0].expires_at) - Date.parse(repo.state.rows[0].observed_at)).toBe(14 * 86_400_000);
  });

  it("does not store marketplace-derived observations (they are Cheapskit's own listings), mismatched variants, or LOW-identity pages", async () => {
    const repo = createFakeIntelligenceRepo();

    const power: MarketPriceQuery = { brand: "anker", model: "powercore", variant: null, shopeeTitle: "Anker PowerCore 10000mAh Power Bank" };

    await persistAcceptedObservations(
      power,
      [
        live("m.example", 100, { sourceType: "MARKETPLACE", productTitle: power.shopeeTitle ?? null }),
        live("x.my", 90, { identityConfidence: "LOW", productTitle: power.shopeeTitle ?? null }),
        live("big.my", 80, { productTitle: "Anker PowerCore 20000mAh Power Bank" }), // a different capacity: rejected
        live("amb.my", 85, { productTitle: "Anker PowerCore Power Bank" }), // capacity unstated on one side: kept, as LOW context
        live("ok.my", 280, { productTitle: power.shopeeTitle ?? null }),
      ],
      {},
      { repo, now: NOW }
    );

    expect(repo.state.rows.map((row) => row.hostname).sort()).toEqual(["amb.my", "ok.my"]);
    expect(repo.state.rows.find((row) => row.hostname === "amb.my")).toMatchObject({ evidence_quality: "LOW", variant_safety: "ambiguous_variant" });
  });

  it("re-observing the same URL the same day updates in place (idempotent)", async () => {
    const repo = createFakeIntelligenceRepo();

    await persistAcceptedObservations(QUERY, [live("a.my", 280)], {}, { repo, now: NOW });
    await persistAcceptedObservations(QUERY, [live("a.my", 275)], {}, { repo, now: NOW });

    expect(repo.state.rows).toHaveLength(1);
    expect(repo.state.rows[0].price).toBe(275);
  });

  it("official RRPs get the longer life", async () => {
    const repo = createFakeIntelligenceRepo();

    await persistAcceptedObservations(QUERY, [live("brand.my", 399, { sourceType: "OFFICIAL_MY_RRP" })], {}, { repo, now: NOW });

    expect(repo.state.rows[0]).toMatchObject({ is_official_rrp: true, evidence_source: "official_rrp" });
    expect(Date.parse(repo.state.rows[0].expires_at) - Date.parse(repo.state.rows[0].observed_at)).toBe(120 * 86_400_000);
  });

  it("no key -> nothing written", async () => {
    const repo = createFakeIntelligenceRepo();

    expect(await persistAcceptedObservations({ brand: null, model: null }, [live("a.my", 1)], {}, { repo, now: NOW })).toBe(false);
    expect(repo.state.upserts).toBe(0);
  });
});
