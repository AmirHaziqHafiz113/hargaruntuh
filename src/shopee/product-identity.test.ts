import { describe, expect, it } from "vitest";

import { extractModelCode, extractShopeeProductIdentity, normalizeModelCode } from "./product-identity";

describe("extractShopeeProductIdentity", () => {
  it("extracts brand/model from the Razer example", () => {
    const result = extractShopeeProductIdentity("Razer BlackShark V2 X Gaming Headset Wired Esports Headphone Original Malaysia Warranty");

    expect(result.brand).toBe("razer");
    expect(result.model).toBe("BlackShark V2 X Gaming Headset Wired");
    expect(result.confidence).not.toBe("LOW");
    expect(result.searchName).toContain("razer");
  });

  it("recognises DESSINI — production bug fix (task Part B): a giant Shopee SEO title used to yield LOW confidence, null brand, and skip the market-benchmark pipeline entirely because 'dessini' was missing from the known-brand list", () => {
    const result = extractShopeeProductIdentity(
      "DESSINI ITALY Auto Ignition Dual Fuel Gas Cooker Butane Propane LPG Hob Burner Cooktop Tabletop Portable Picnic Stove"
    );

    expect(result.brand).toBe("dessini");
    expect(result.confidence).not.toBe("LOW");
  });

  it("stops the model at the first marketing noise word", () => {
    const result = extractShopeeProductIdentity("Logitech G102 Lightsync Gaming Mouse Original 100% Authentic Malaysia");

    expect(result.brand).toBe("logitech");
    expect(result.model?.toLowerCase()).not.toContain("original");
    expect(result.model?.toLowerCase()).not.toContain("malaysia");
  });

  it("stops the model at a punctuation boundary", () => {
    const result = extractShopeeProductIdentity("Haier 20KG Washer (Front Load) - Energy Saving");

    expect(result.brand).toBe("haier");
    expect(result.model).toBe("20KG Washer");
  });

  it("extracts a color variant when present", () => {
    const result = extractShopeeProductIdentity("Razer BlackShark V2 X Black Gaming Headset");

    expect(result.variant).toBe("black");
  });

  it("returns LOW confidence with null brand/model when no known brand is found, and is NOT discovery-eligible for a purely descriptive/generic title", () => {
    const result = extractShopeeProductIdentity("Wireless Gaming Headset with Mic Noise Cancelling");

    expect(result).toEqual({
      brand: null,
      model: null,
      variant: null,
      searchName: "",
      confidence: "LOW",
      discoveryEligible: false,
      possibleBrand: null,
      possibleModel: null,
      modelNumber: null,
    });
  });

  it("returns LOW confidence for a blank title", () => {
    expect(extractShopeeProductIdentity("").confidence).toBe("LOW");
    expect(extractShopeeProductIdentity("   ").confidence).toBe("LOW");
    expect(extractShopeeProductIdentity("").discoveryEligible).toBe(false);
  });

  it("never invents a brand/model that isn't in the title", () => {
    const result = extractShopeeProductIdentity("Generic USB Cable 1m");

    expect(result.brand).toBeNull();
    expect(result.model).toBeNull();
  });

  it("bounds the model to a small number of tokens even with no stopword/punctuation boundary", () => {
    const result = extractShopeeProductIdentity("Sony WH one two three four five six seven eight nine ten");

    expect(result.model?.split(/\s+/).length).toBeLessThanOrEqual(6);
  });
});

describe("extractShopeeProductIdentity — discoveryEligible/possibleBrand (production bug fix: 'KNOWN_BRANDS must not become a whitelist for market discovery')", () => {
  it("A: a known-brand title is ALWAYS discovery-eligible, with possibleBrand left null (the real, curated brand already fills that role)", () => {
    const result = extractShopeeProductIdentity("Razer BlackShark V2 X Gaming Headset");

    expect(result.discoveryEligible).toBe(true);
    expect(result.possibleBrand).toBeNull();
  });

  it("B: NOVATEQ — a completely fictional, unlisted brand — with a distinctive title is discovery-eligible even though confidence stays LOW", () => {
    const result = extractShopeeProductIdentity("NOVATEQ X500 Portable Air Cooler 5L");

    expect(result.brand).toBeNull();
    expect(result.confidence).toBe("LOW");
    expect(result.discoveryEligible).toBe(true);
    expect(result.possibleBrand).toBe("NOVATEQ");
    expect(result.possibleModel).toContain("X500");
    expect(result.possibleModel).toContain("Cooler");
  });

  it("B2: an unlisted, DESSINI-shaped title (leading ALL-CAPS brand-like token + model number) is discovery-eligible", () => {
    const result = extractShopeeProductIdentity("ZORVEX Dual Fuel Gas Cooker DS-G01");

    expect(result.brand).toBeNull();
    expect(result.discoveryEligible).toBe(true);
    expect(result.possibleBrand).toBe("ZORVEX");
  });

  it("B3: ACME Turbo Blender 2L 1200W — leading brand-like token plus capacity/spec tokens", () => {
    const result = extractShopeeProductIdentity("ACME Turbo Blender 2L 1200W");

    expect(result.discoveryEligible).toBe(true);
    expect(result.possibleBrand).toBe("ACME");
  });

  it("B4: XYZ X200 Wireless Headphones — leading brand-like token plus a model-like token", () => {
    const result = extractShopeeProductIdentity("XYZ X200 Wireless Headphones");

    expect(result.discoveryEligible).toBe(true);
    expect(result.possibleBrand).toBe("XYZ");
  });

  it("C: purely generic marketing titles are NOT discovery-eligible — never wastes a Tavily call on 'Special Offer'/'Best Product'/'New Arrival'", () => {
    expect(extractShopeeProductIdentity("Special Offer").discoveryEligible).toBe(false);
    expect(extractShopeeProductIdentity("Best Product").discoveryEligible).toBe(false);
    expect(extractShopeeProductIdentity("New Arrival").discoveryEligible).toBe(false);
  });

  it("possibleBrand is null whenever discoveryEligible is false", () => {
    expect(extractShopeeProductIdentity("Special Offer").possibleBrand).toBeNull();
  });

  it("does not mistake a generic acronym ('USB') or a bare length token ('1m') for a brand/model signal — a truly commodity title stays ineligible", () => {
    const result = extractShopeeProductIdentity("Generic USB Cable 1m");

    expect(result.discoveryEligible).toBe(false);
    expect(result.possibleBrand).toBeNull();
  });
});

describe("extractModelCode / modelNumber", () => {
  it("keeps a trailing model code the 6-token model phrase cuts off (production Sharp title)", () => {
    const identity = extractShopeeProductIdentity("Sharp J-Tech Inverter Plasmacluster Air Conditioner 2.0HP AHXP18YMD");

    expect(identity.modelNumber).toBe("AHXP18YMD");
    expect(identity.model).not.toContain("AHXP18YMD");
  });

  it.each([
    ["Sony WH-1000XM6 Wireless Headphones", "WH-1000XM6"],
    ["Samsung 55 inch TV UA55DU8000", "UA55DU8000"],
    ["Samsung Galaxy S25 SM-S938B 256GB", "SM-S938B"],
  ])("finds the explicit code in %s", (title, code) => {
    expect(extractModelCode(title)).toBe(code);
  });

  it("never manufactures one: specs, standards, plain words and ambiguous titles yield null", () => {
    expect(extractModelCode("Cool Gadget 128GB 2.0HP 55inch")).toBeNull();
    expect(extractModelCode("Router WiFi6 Bluetooth5 DDR5")).toBeNull();
    expect(extractModelCode("Two codes AHXP18YMD and AHXP13YMD")).toBeNull();
    expect(extractModelCode("Sharp J-Tech Inverter")).toBeNull();
  });

  it("normalizeModelCode ignores case and separators only", () => {
    expect(normalizeModelCode("WH-1000XM6")).toBe(normalizeModelCode("wh 1000xm6"));
    expect(normalizeModelCode("AHXP18YMD")).not.toBe(normalizeModelCode("AHXP18YMD-W"));
  });
});
