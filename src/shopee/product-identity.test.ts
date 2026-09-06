import { describe, expect, it } from "vitest";

import { extractShopeeProductIdentity } from "./product-identity";

describe("extractShopeeProductIdentity", () => {
  it("extracts brand/model from the Razer example", () => {
    const result = extractShopeeProductIdentity("Razer BlackShark V2 X Gaming Headset Wired Esports Headphone Original Malaysia Warranty");

    expect(result.brand).toBe("razer");
    expect(result.model).toBe("BlackShark V2 X Gaming Headset Wired");
    expect(result.confidence).not.toBe("LOW");
    expect(result.searchName).toContain("razer");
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

  it("returns LOW confidence with null brand/model when no known brand is found", () => {
    const result = extractShopeeProductIdentity("Wireless Gaming Headset with Mic Noise Cancelling");

    expect(result).toEqual({ brand: null, model: null, variant: null, searchName: "", confidence: "LOW" });
  });

  it("returns LOW confidence for a blank title", () => {
    expect(extractShopeeProductIdentity("").confidence).toBe("LOW");
    expect(extractShopeeProductIdentity("   ").confidence).toBe("LOW");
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
