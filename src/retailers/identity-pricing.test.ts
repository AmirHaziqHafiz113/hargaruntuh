import { describe, expect, it } from "vitest";

import { chooseBestOffers } from "./affiliate/strategy";
import { crossRetailerClaim, toMarketObservations } from "./evidence/stage11";
import { classifyCrossRetailerMatch } from "./identity/cross-match";
import { buildCoverage } from "./pricing/coverage";
import { compareRetailers } from "./pricing/compare";
import { NOW, SHARP, hoursAgo, sharpListings, view } from "./test-helpers";

import { classifyObservation } from "@/intelligence/observation-policy";
import { computeEconomics } from "@/marketing/economics";
import { validateCopy } from "@/marketing/claims";
import { chooseAngle } from "@/marketing/angles";
import { makeFacts, strongIntelligence } from "@/marketing/test-helpers";

const match = (a: string, b: string, brandA: string | null = "Sharp", brandB: string | null = "Sharp") => classifyCrossRetailerMatch({ title: a, brand: brandA }, { title: b, brand: brandB });

describe("cross-retailer identity (exact model code dominates title similarity)", () => {
  it("the same exact model code across differently-worded retailer titles is a MATCH", () => {
    expect(match(SHARP, "SHARP 2.0HP J-Tech Inverter Air Conditioner AHXP18YMD")).toMatchObject({ result: "MATCH", basis: "model_code_exact" });
    expect(match(SHARP, "Sharp AHXP18YMD Aircond").result).toBe("MATCH");
  });

  it("a different model code or suffix is NO_MATCH however similar the titles are", () => {
    expect(match(SHARP, "Sharp J-Tech Inverter Plasmacluster Air Conditioner 2.0HP AHXP18YMD-W")).toMatchObject({ result: "NO_MATCH", basis: "model_code_differs" });
    expect(match(SHARP, "Sharp J-Tech Inverter Plasmacluster Air Conditioner 2.0HP AHXP13YMD").result).toBe("NO_MATCH");
  });

  it("capacity, generation, pack and colour conflicts are NO_MATCH", () => {
    expect(match("Sharp Air Conditioner 1.0HP J-Tech", "Sharp Air Conditioner 2.0HP J-Tech").basis).toBe("variant_conflict");
    expect(match("Anker PowerCore 20000mAh", "Anker PowerCore 10000mAh").result).toBe("NO_MATCH");
    expect(match("Sony WH-1000XM5 Black", "Sony WH-1000XM5 Silver").basis).toBe("colour_differs");
    expect(match("Samsung Galaxy Buds 2nd gen", "Samsung Galaxy Buds 3rd gen").result).toBe("NO_MATCH");
  });

  it("a different brand is NO_MATCH", () => {
    expect(match("Sharp AHXP18YMD", "Daikin AHXP18YMD", "Sharp", "Daikin").basis).toBe("brand_differs");
  });

  it("similar titles alone never reach MATCH: one-sided code is POSSIBLE_MATCH; mid similarity is AMBIGUOUS", () => {
    expect(match(SHARP, "Sharp J-Tech Inverter Plasmacluster Air Conditioner 2.0HP")).toMatchObject({ result: "POSSIBLE_MATCH", basis: "model_code_missing_one_side" });
    expect(match("Philips Air Fryer Digital Large Window", "Philips Air Fryer Rapid Air Large Window Smart", "Philips", "Philips").result).toBe("AMBIGUOUS");
    expect(match("Dyson Vacuum Cleaner Cordless Stick", "Dyson Hair Dryer Supersonic Professional Edition", "Dyson", "Dyson").result).toBe("NO_MATCH");
  });
});

describe("cross-retailer price intelligence", () => {
  const now = NOW;

  it("lowest / median / highest / spread across independent retailers, with a retailer count", () => {
    const comparison = compareRetailers(sharpListings(), { now, focusListingId: "sen" });

    expect(comparison.all).toMatchObject({ count: 4, lowest: 899, highest: 1199, spread: 300, retailerGroups: 4 });
    expect(comparison.all.median).toBe(1124);
    expect(comparison.cheapest).toMatchObject({ listingId: "shopee", price: 899 });
    expect(comparison.focus).toMatchObject({ vsCheapest: 200, vsMedian: -25 });
  });

  it("independent evidence excludes marketplaces and the focus's own retailer group, and uses Stage 11's market stats", () => {
    const comparison = compareRetailers(sharpListings(), { now, focusListingId: "sen" });
    const exclusions = Object.fromEntries(comparison.listings.map((entry) => [entry.view.listingId, entry.evidenceExclusion]));

    expect(exclusions).toMatchObject({ sen: "same_retailer_group", shopee: "not_evidence_eligible", hn: null, courts: null });
    expect(comparison.evidence.retailerCount).toBe(2);
    expect(comparison.evidence.market.median).toBe(1174);
    expect(comparison.evidence.market.confidence).toBe("MEDIUM"); // two independent retailers, per Stage 11's rule
  });

  it("the same retailer's duplicate listings and its group sibling (Senheng + SenQ) are never double-counted", () => {
    const listings = [
      view({ listingId: "a1", retailerId: "courts", retailerName: "COURTS Malaysia", currentPrice: 1200 }),
      view({ listingId: "a2", retailerId: "courts", retailerName: "COURTS Malaysia", currentPrice: 1100 }),
      view({ listingId: "b1", retailerId: "senheng", currentPrice: 1150 }),
      view({ listingId: "b2", retailerId: "senq", retailerName: "SenQ", currentPrice: 1160 }),
    ];
    const comparison = compareRetailers(listings, { now });

    expect(comparison.all.retailerGroups).toBe(2); // courts, senheng-group
    expect(comparison.evidence.retailerCount).toBe(2);
    expect(comparison.evidence.observationInputs.map((input) => input.price).sort()).toEqual([1100, 1150]); // the cheapest per group only
    expect(comparison.listings.find((entry) => entry.view.listingId === "a1")!.priceExclusion).toBe("duplicate_retailer");
    expect(comparison.listings.find((entry) => entry.view.listingId === "b2")!.priceExclusion).toBe("duplicate_retailer");
  });

  it("a seller's original price is display-only: it can never change a statistic or become evidence", () => {
    const withSeller = sharpListings().map((entry) => ({ ...entry, sellerOriginalPrice: 1 }));

    expect(compareRetailers(withSeller, { now, focusListingId: "sen" })).toEqual({ ...compareRetailers(sharpListings(), { now, focusListingId: "sen" }), listings: expect.anything() });
    expect(compareRetailers(withSeller, { now, focusListingId: "sen" }).evidence.observationInputs.every((input) => input.price >= 1000)).toBe(true);
  });

  it("stale, inactive, out-of-stock and priceless listings are excluded from prices and from evidence", () => {
    const listings = [
      ...sharpListings().slice(0, 2),
      view({ listingId: "stale", retailerId: "courts", currentPrice: 500, lastSeenAt: hoursAgo(200), title: SHARP }),
      view({ listingId: "oos", retailerId: "tbm", retailerName: "TBM Online", currentPrice: 500, stock: "out_of_stock" }),
      view({ listingId: "off", retailerId: "machines", retailerName: "Machines", currentPrice: 500, isActive: false }),
      view({ listingId: "zero", retailerId: "switch", retailerName: "Switch", currentPrice: 0 }),
    ];
    const comparison = compareRetailers(listings, { now });
    const why = Object.fromEntries(comparison.listings.map((entry) => [entry.view.listingId, entry.priceExclusion]));

    expect(why).toMatchObject({ stale: "stale", oos: "out_of_stock", off: "inactive", zero: "no_price" });
    expect(comparison.all.lowest).toBe(1099);
    expect(comparison.evidence.observationInputs.every((input) => input.price >= 1099)).toBe(true);
  });

  it("listings that are not an exact identity match never count as evidence (possible matches are shown but excluded)", () => {
    const listings = [
      view({ listingId: "a" }),
      view({ listingId: "b", retailerId: "courts", retailerName: "COURTS Malaysia", currentPrice: 900, title: "Sharp J-Tech Inverter Plasmacluster Air Conditioner 2.0HP" }),
      view({ listingId: "c", retailerId: "tbm", retailerName: "TBM Online", currentPrice: 800, title: "Sharp J-Tech Inverter Plasmacluster Air Conditioner 2.0HP AHXP18YMD-W" }),
    ];
    const comparison = compareRetailers(listings, { now, focusListingId: "a" });
    const by = Object.fromEntries(comparison.listings.map((entry) => [entry.view.listingId, entry]));

    expect(by.b.identity).toBe("POSSIBLE_MATCH");
    expect(by.b.evidenceExclusion).toBe("identity_possible_only");
    expect(by.b.priceExclusion).toBeNull(); // shown in the comparison
    expect(by.c.identity).toBe("NO_MATCH");
    expect(by.c.priceExclusion).toBe("identity_not_matched");
    expect(comparison.evidence.retailerCount).toBe(0);
  });

  it("affiliate availability is independent of evidence: a retailer without any affiliate still counts; a marketplace with one does not", () => {
    const comparison = compareRetailers(sharpListings(), { now, focusListingId: "hn" });
    const by = Object.fromEntries(comparison.listings.map((entry) => [entry.view.listingId, entry.evidenceExclusion]));

    expect(by.sen).toBeNull(); // no affiliate link, still evidence
    expect(by.shopee).toBe("not_evidence_eligible"); // has an affiliate link, still not evidence
  });

  it("best price vs best monetizable are reported honestly, and may differ", () => {
    const comparison = compareRetailers(sharpListings(), { now });
    const offers = chooseBestOffers(comparison);

    expect(offers.BEST_PRICE).toMatchObject({ listingId: "shopee" });
    expect(offers.BEST_MONETIZABLE).toMatchObject({ listingId: "shopee" });
    expect(offers.differs).toBe(false);

    const noAffiliateOnCheapest = compareRetailers(sharpListings().map((entry) => (entry.listingId === "shopee" ? { ...entry, affiliateUrlPresent: false } : entry.listingId === "hn" ? { ...entry, affiliateUrlPresent: true } : entry)), { now });
    const differing = chooseBestOffers(noAffiliateOnCheapest);

    expect(differing).toMatchObject({ differs: true, BEST_PRICE: { listingId: "shopee" }, BEST_MONETIZABLE: { listingId: "hn" }, monetizableGap: { rm: 300, pct: 33.4 } });
    expect(differing.note).toMatch(/not the cheapest monetizable/);
    expect(chooseBestOffers(compareRetailers(sharpListings().map((entry) => ({ ...entry, affiliateUrlPresent: false })), { now })).BEST_MONETIZABLE).toBeNull();
  });

  it("coverage counts independent retailers per product", () => {
    const solo = view({ listingId: "solo", productId: "prod-2", title: "Philips Air Fryer HD9200" });
    const coverage = buildCoverage([...sharpListings(), solo], now, (productId) => (productId === "prod-1" ? "Appliances" : null));

    expect(coverage.byRetailerCount).toEqual({ one: 1, two: 0, threePlus: 1 });
    expect(coverage.multiRetailerProductIds).toEqual(["prod-1"]);
    expect(coverage.categories).toEqual(expect.arrayContaining([{ category: "Appliances", products: 1, multiRetailer: 1 }]));
  });
});

describe("Stage 11 / Stage 12 compatibility", () => {
  it("retailer evidence is valid Stage 11 input: it classifies as credible quality and converts to market observations", () => {
    const comparison = compareRetailers(sharpListings(), { now: NOW, focusListingId: "sen" });

    for (const input of comparison.evidence.observationInputs) expect(classifyObservation(input, NOW)).toEqual({ quality: "MEDIUM" });

    const observations = toMarketObservations(comparison);

    expect(observations).toHaveLength(2);
    expect(observations.every((observation) => observation.sourceType === "ESTABLISHED_RETAILER" && observation.identityConfidence === "HIGH")).toBe(true);
  });

  it("the cross-retailer statement is only allowed with 2+ independent retailers, MEDIUM+ confidence, fresh and below the median", () => {
    const rich = compareRetailers(
      [
        view({ listingId: "f", retailerId: "tbm", retailerName: "TBM Online", currentPrice: 799 }),
        view({ listingId: "a", retailerId: "senheng", currentPrice: 999 }),
        view({ listingId: "b", retailerId: "courts", retailerName: "COURTS Malaysia", currentPrice: 1099 }),
        view({ listingId: "c", retailerId: "harvey-norman", retailerName: "Harvey Norman Malaysia", currentPrice: 999 }),
      ],
      { now: NOW, focusListingId: "f" }
    );
    const claim = crossRetailerClaim(rich, { retailerName: "TBM Online", price: 799 });

    expect(claim).toMatchObject({ allowed: true, retailerCount: 3, evidenceMedian: 999 });
    expect(claim.statement).toBe("RM799 at TBM Online, compared with a RM999 median across 3 other retailers");

    expect(crossRetailerClaim(compareRetailers([view({ listingId: "f" }), view({ listingId: "a", retailerId: "courts", retailerName: "COURTS Malaysia" })], { now: NOW, focusListingId: "f" }), { retailerName: "x", price: 500 }).allowed).toBe(false);
    expect(crossRetailerClaim(rich, { retailerName: "TBM Online", price: 1200 })).toMatchObject({ allowed: false, reason: "the price is not below the independent median" });
    expect(crossRetailerClaim(rich, null).allowed).toBe(false);

    const stale = compareRetailers(rich.listings.map((entry) => ({ ...entry.view, lastSeenAt: entry.view.listingId === "f" ? hoursAgo(1) : hoursAgo(100) })), { now: NOW, focusListingId: "f" });

    expect(crossRetailerClaim(stale, { retailerName: "TBM Online", price: 799 }).allowed).toBe(false);
  });

  it("a supported statement passes Stage 12's unchanged claim validator when the facts match (no weakening needed)", () => {
    const facts = makeFacts({ currentPrice: 799, intelligence: strongIntelligence({ referencePrice: null, referenceSource: "market", marketMedian: 999, marketRetailerCount: 3, marketPosition: "below_market_median", historicalPosition: "normal_price" }) });
    const economics = computeEconomics(facts, NOW);
    const text = `RM799 at TBM Online, compared with a RM999 median across 3 other retailers\nhttps://cheapskit.com/p`;

    expect(chooseAngle(facts, economics)?.angle).toBe("BELOW_MARKET");
    expect(validateCopy(text, { currentPrice: 799, economics, rrpAvailable: false, popularSupported: false, destinationUrl: "https://cheapskit.com/p", platform: "x" }).violations).toEqual([]);
    // An unsupported number is still rejected by Stage 12.
    expect(validateCopy(text.replace("RM999", "RM1,500"), { currentPrice: 799, economics, rrpAvailable: false, popularSupported: false, destinationUrl: "https://cheapskit.com/p", platform: "x" }).valid).toBe(false);
  });
});
