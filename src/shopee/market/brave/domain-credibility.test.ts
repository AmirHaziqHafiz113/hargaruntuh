import { describe, expect, it } from "vitest";

import { classifyRetailDomainCredibility } from "./domain-credibility";

describe("classifyRetailDomainCredibility", () => {
  it("classifies the brand's own domain as OFFICIAL_BRAND (never OFFICIAL_MY_RRP — a domain classification is not an RRP claim)", () => {
    const result = classifyRetailDomainCredibility({
      url: "https://www.razer.com/my-en/gaming-headsets/razer-barracuda-x",
      brand: "razer",
      knownRetailerHostnames: new Set(),
    });

    expect(result).toBe("OFFICIAL_BRAND");
  });

  it("never classifies a domain that merely CONTAINS the brand name as official (razershop.com.my is a different registrant)", () => {
    const result = classifyRetailDomainCredibility({
      url: "https://razershop.com.my/product/x",
      brand: "razer",
      knownRetailerHostnames: new Set(),
    });

    expect(result).not.toBe("OFFICIAL_BRAND");
  });

  it("classifies an already-onboarded (Retailer Scout) hostname as KNOWN_RETAILER", () => {
    const result = classifyRetailDomainCredibility({
      url: "https://machines.com.my/product/razer-barracuda-x",
      brand: "razer",
      knownRetailerHostnames: new Set(["machines.com.my"]),
    });

    expect(result).toBe("KNOWN_RETAILER");
  });

  // Test A: an arbitrary unknown .my ecommerce-looking domain -> UNKNOWN_RETAILER.
  it("A: an arbitrary unknown .my ecommerce-looking domain classifies as UNKNOWN_RETAILER, never upgraded merely by looking Malaysian", () => {
    const result = classifyRetailDomainCredibility({
      url: "https://coolgadgets.com.my/product/razer-barracuda-x",
      brand: "razer",
      knownRetailerHostnames: new Set(),
    });

    expect(result).toBe("UNKNOWN_RETAILER");
  });

  // Test B: an unknown domain containing "store" is still UNKNOWN_RETAILER.
  it("B: an unknown domain containing 'store' in its name is still UNKNOWN_RETAILER", () => {
    const result = classifyRetailDomainCredibility({
      url: "https://the-gadget-store.com.my/product/razer-barracuda-x",
      brand: "razer",
      knownRetailerHostnames: new Set(),
    });

    expect(result).toBe("UNKNOWN_RETAILER");
  });

  it("is never upgraded by a 'shop'/'buy' word in the URL path, or by having a price at all — only domain identity matters", () => {
    const result = classifyRetailDomainCredibility({
      url: "https://randomsite.com.my/shop/buy/razer-barracuda-x",
      brand: "razer",
      knownRetailerHostnames: new Set(),
    });

    expect(result).toBe("UNKNOWN_RETAILER");
  });

  it("classifies a generic e-commerce-platform storefront (myshopify.com) as UNKNOWN_RETAILER", () => {
    const result = classifyRetailDomainCredibility({
      url: "https://random-store.myshopify.com/products/razer-barracuda-x",
      brand: "razer",
      knownRetailerHostnames: new Set(),
    });

    expect(result).toBe("UNKNOWN_RETAILER");
  });

  it("classifies an unparseable URL as UNKNOWN_RETAILER, never throwing", () => {
    const result = classifyRetailDomainCredibility({ url: "not a url", brand: "razer", knownRetailerHostnames: new Set() });

    expect(result).toBe("UNKNOWN_RETAILER");
  });

  // Test H (this round): a domain that merely CONTAINS the brand name is never OFFICIAL_BRAND, even with an explicit mapping present for a DIFFERENT domain.
  it("H: a fake brand-containing domain is never OFFICIAL_BRAND, even when a verified mapping exists for the real domain", () => {
    const result = classifyRetailDomainCredibility({
      url: "https://best-razer-shop.example/product/razer-barracuda-x",
      brand: "razer",
      knownRetailerHostnames: new Set(),
      verifiedBrandDomains: { razer: ["razer-my-authorized-distributor.example"] },
    });

    expect(result).not.toBe("OFFICIAL_BRAND");
    expect(result).toBe("UNKNOWN_RETAILER");
  });

  // Test I: an explicit verified official brand domain mapping (a real distributor domain that doesn't literally contain the brand as a label) -> OFFICIAL_BRAND.
  it("I: an explicit verified brand-domain mapping classifies as OFFICIAL_BRAND even without the exact-label match", () => {
    const result = classifyRetailDomainCredibility({
      url: "https://razer-my-authorized-distributor.example/product/razer-barracuda-x",
      brand: "razer",
      knownRetailerHostnames: new Set(),
      verifiedBrandDomains: { razer: ["razer-my-authorized-distributor.example"] },
    });

    expect(result).toBe("OFFICIAL_BRAND");
  });

  it("with no verified mapping supplied at all, a non-label-matching domain stays UNKNOWN_RETAILER (the documented default)", () => {
    const result = classifyRetailDomainCredibility({
      url: "https://razer-my-authorized-distributor.example/product/razer-barracuda-x",
      brand: "razer",
      knownRetailerHostnames: new Set(),
    });

    expect(result).toBe("UNKNOWN_RETAILER");
  });
});
