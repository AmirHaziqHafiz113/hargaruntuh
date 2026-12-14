import { describe, expect, it } from "vitest";

import { createHtmlFetchProvider, normalizeExtractedProduct } from "./provider/html-fetch";
import { capabilitySet } from "./provider/contract";
import { createShopeeBridgeProvider } from "./provider/shopee-bridge";
import { enabledRetailers, findRetailerByHostname, findRetailerByName, getRetailer, hasCapability, listRetailers, retailerGroup } from "./registry";
import { loadRetailerProvider } from "./registry/providers";
import { affiliateCoverage } from "./affiliate/strategy";

describe("retailer registry", () => {
  const all = listRetailers();

  it("every entry is complete and ids are unique", () => {
    expect(new Set(all.map((def) => def.id)).size).toBe(all.length);

    for (const def of all) {
      expect(def.displayName).toBeTruthy();
      expect(def.country).toBe("MY");
      expect(def.capabilities.length).toBeGreaterThan(0);
      expect(def.budget.perRunRequests).toBeGreaterThan(0);
      expect(def.budget.retryLimit).toBeLessThanOrEqual(2);
      expect(def.budget.dailyRequests).toBeGreaterThanOrEqual(def.budget.perRunRequests);
      expect(["FREE_DB", "FREE_FETCH", "LOW_COST", "PAID"]).toContain(def.budget.costClass);
    }
  });

  it("the initial Malaysian universe is classified honestly (nothing was probed)", () => {
    const klass = Object.fromEntries(all.map((def) => [def.id, def.feasibility]));

    expect(klass).toMatchObject({
      "shopee-my": "READY_EXISTING",
      senheng: "READY_EXISTING",
      senq: "READY_EXISTING",
      "harvey-norman": "PROVIDER_POSSIBLE",
      courts: "PROVIDER_POSSIBLE",
      "lazada-my": "AFFILIATE_ONLY",
      directd: "BLOCKED_OR_UNKNOWN",
      "official-brand-stores": "MANUAL_ONLY",
    });
    for (const id of ["tbm", "urban-republic", "machines", "switch", "all-it", "thunder-match"]) expect(getRetailer(id)).toBeDefined();
  });

  it("only the already-onboarded retailers are enabled; everything else is off until onboarded", () => {
    expect(enabledRetailers().map((def) => def.id).sort()).toEqual(["senheng", "senq", "shopee-my"]);
    expect(enabledRetailers("discovery").length).toBe(3);
    expect(all.filter((def) => def.domainConfirmed).map((def) => def.id).sort()).toEqual(["senheng", "senq", "shopee-my"]);
  });

  it("lookups by hostname, name and group; Senheng and SenQ are one evidence group", () => {
    expect(findRetailerByHostname("www.senheng.com.my")?.id).toBe("senheng");
    expect(findRetailerByHostname("shop.courts.com.my")?.id).toBe("courts");
    expect(findRetailerByHostname("notsenheng.com.my.evil.test")).toBeUndefined();
    expect(findRetailerByName("Shopee Malaysia")?.id).toBe("shopee-my");
    expect(findRetailerByName("nope")).toBeUndefined();
    expect(retailerGroup("senq")).toBe(retailerGroup("senheng"));
    expect(retailerGroup("courts")).toBe("courts");
  });

  it("marketplaces are never independent evidence; affiliate state is independent of evidence eligibility", () => {
    for (const def of all.filter((entry) => entry.kind === "marketplace")) expect(def.evidenceEligible).toBe(false);

    const senheng = getRetailer("senheng")!;

    expect(senheng.evidenceEligible).toBe(true);
    expect(senheng.affiliate.state).toBe("UNKNOWN");

    const roles = Object.fromEntries(affiliateCoverage(all).map((row) => [row.retailerId, row.role]));

    expect(roles["shopee-my"]).toBe("monetizable");
    expect(roles.senheng).toBe("evidence_only");
  });

  it("capabilities are declared per retailer, not assumed", () => {
    expect(hasCapability(getRetailer("shopee-my")!, "ORIGINAL_PRICE")).toBe(true);
    expect(hasCapability(getRetailer("senheng")!, "ORIGINAL_PRICE")).toBe(false);
    expect(hasCapability(getRetailer("lazada-my")!, "PRODUCT_DETAIL")).toBe(false);
  });
});

describe("provider contract", () => {
  it("providers declare capabilities; the Shopee bridge has no discover/fetch (existing pipeline owns them)", () => {
    const bridge = createShopeeBridgeProvider(getRetailer("shopee-my")!);

    expect(bridge.capabilities.has("AFFILIATE_LINK")).toBe(true);
    expect(bridge.discover).toBeUndefined();
    expect(bridge.fetchProduct).toBeUndefined();
    expect(capabilitySet(getRetailer("senheng")!).has("PRICE")).toBe(true);
  });

  it("providers resolve lazily by registry entry; manual retailers have none", async () => {
    expect((await loadRetailerProvider(getRetailer("senheng")!))?.retailerId).toBe("senheng");
    expect((await loadRetailerProvider(getRetailer("shopee-my")!))?.retailerId).toBe("shopee-my");
    expect(await loadRetailerProvider(getRetailer("lazada-my")!)).toBeNull();
  });

  it("the generic HTML provider normalises into the engine's NormalizedListing and rejects unusable pages", () => {
    const def = { ...getRetailer("senheng")!, marketplaceSlug: "senheng-com-my" };
    const listing = normalizeExtractedProduct(def, { merchant: "Senheng", title: " Sharp Aircond AHXP18YMD ", url: "https://www.senheng.com.my/sharp-ahxp18ymd", currentPrice: 1099, currency: "MYR", availability: "in_stock" });

    expect(listing).toMatchObject({ marketplaceSlug: "senheng-com-my", title: "Sharp Aircond AHXP18YMD", currentPrice: 1099, merchantName: "Senheng", externalMerchantId: "senheng", stockStatus: "in_stock" });
    expect(listing.externalProductId).toContain("senheng.com.my");
    expect(() => normalizeExtractedProduct(def, { title: "x", url: "https://a.test/x", currentPrice: 0 })).toThrow("price_missing");
    expect(() => normalizeExtractedProduct(getRetailer("harvey-norman")!, { title: "x", url: "https://a.test/x", currentPrice: 5 })).toThrow("retailer_not_onboarded");
    expect(createHtmlFetchProvider(def).fetchProduct).toBeTypeOf("function");
  });
});
