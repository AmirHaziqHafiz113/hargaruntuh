import { describe, expect, it } from "vitest";

import { compareVariants, extractSpecs } from "./variant";

describe("variant safety", () => {
  it("exact_variant: every shared spec agrees", () => {
    expect(compareVariants("Anker 20000mAh Power Bank 22.5W", "Anker PowerCore 20000 mAh 22.5W", "HIGH")).toBe("exact_variant");
  });

  it("mismatched_variant: a stated spec disagrees (10000mAh vs 20000mAh) -> rejected outright", () => {
    expect(compareVariants("Anker 10000mAh Power Bank", "Anker 20000mAh Power Bank", "HIGH")).toBe("mismatched_variant");
    expect(compareVariants("SSD 512GB", "SSD 1TB", "HIGH")).toBe("mismatched_variant");
  });

  it("ambiguous_variant: a Shopee page listing several capacities (the price may be the cheapest variant)", () => {
    expect(compareVariants("Power Bank 10000mAh/20000mAh/25000mAh", "Power Bank 20000mAh", "HIGH")).toBe("ambiguous_variant");
    expect(compareVariants("Power Bank 20000mAh", "Power Bank 10000mAh 20000mAh", "HIGH")).toBe("ambiguous_variant");
  });

  it("ambiguous_variant: only one side states the capacity", () => {
    expect(compareVariants("Anker Power Bank 20000mAh", "Anker Power Bank", "HIGH")).toBe("ambiguous_variant");
    expect(compareVariants("Anker Power Bank", "Anker Power Bank 20000mAh", "HIGH")).toBe("ambiguous_variant");
  });

  it("likely_same_variant: no comparable spec on either side and a HIGH identity", () => {
    expect(compareVariants("Razer Barracuda X Wireless Gaming Headset", "Razer Barracuda X Wireless Gaming Headset", "HIGH")).toBe("likely_same_variant");
  });

  it("unknown_variant: no specs but identity below HIGH, or a missing title", () => {
    expect(compareVariants("Razer Barracuda X", "Razer Barracuda X", "MEDIUM")).toBe("unknown_variant");
    expect(compareVariants("Razer Barracuda X", null, "HIGH")).toBe("unknown_variant");
    expect(compareVariants(null, "Razer", "HIGH")).toBe("unknown_variant");
  });

  it("normalises units (1TB == 1000GB, kW == 1000W)", () => {
    expect(extractSpecs("1TB SSD").get("storage_gb")).toEqual(new Set([1000]));
    expect(compareVariants("Samsung 1TB SSD", "Samsung 1000GB SSD", "HIGH")).toBe("exact_variant");
  });
});
