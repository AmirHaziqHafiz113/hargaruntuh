import { describe, expect, it } from "vitest";

import {
  categoryNameForSlug,
  classifyProductTitleCategory,
  normalizeSourceCategoryLabel,
  resolveCanonicalProductCategory,
} from "./category-resolver";

describe("classifyProductTitleCategory — production-like examples (task section 13)", () => {
  const cases: Array<[string, string]> = [
    ['Toshiba 75" C350MP QLED VIDA TV', "electronics"],
    ["Khind 16 Inch Table Fan EF1621", "appliances"],
    ["DESSINI ITALY Auto Ignition Dual Fuel Gas Cooker Butane Propane LPG Hob Burner", "home-living"],
    ["ASUS Vivobook S14 OLED Laptop", "electronics"],
    ["Dyson V8 Cordless Vacuum Cleaner", "appliances"],
    ["Razer Seiren Mini USB Condenser Microphone", "gaming"],
    ["Razer BlackWidow V4 Mechanical Gaming Keyboard", "gaming"],
    ["Razer Barracuda X Wireless Gaming Headset", "gaming"],
    ["Robam Gas Burner Built-in Hob", "home-living"],
    ["TP-Link Archer AX55 AX3000 WiFi 6 Router", "electronics"],
    ["Toshiba 8kg Front Load Washing Machine", "appliances"],
    ["Haier 450L Multi Door Refrigerator", "appliances"],
    ["Samsung Bespoke Jet Bagless Vacuum Cleaner", "appliances"],
    ["Sharp Air Purifier Replacement Deodorizing Filter", null as unknown as string],
    ["Sharp PlasmaCluster Air Purifier FP-J60L", "appliances"],
    ["Midea 13kg Top Load Washer", "appliances"],
  ];

  it.each(cases)('classifies "%s" -> %s', (title, expected) => {
    expect(classifyProductTitleCategory(title)).toBe(expected ?? undefined);
  });

  it('detects TV from a bare SEO-style title: 75" E4S QLED VIDA TV', () => {
    expect(classifyProductTitleCategory('75" E4S QLED VIDA TV')).toBe("electronics");
  });

  it("13kg Top Load Washer -> appliances", () => {
    expect(classifyProductTitleCategory("13kg Top Load Washer")).toBe("appliances");
  });

  it("18KG Front Load Washer -> appliances (uppercase, no space before unit)", () => {
    expect(classifyProductTitleCategory("18KG Front Load Washer")).toBe("appliances");
  });

  it("616L Multi Door Refrigerator -> appliances", () => {
    expect(classifyProductTitleCategory("616L Multi Door Refrigerator")).toBe("appliances");
  });

  it("Dual Fuel Gas Cooker -> home-living", () => {
    expect(classifyProductTitleCategory("Dual Fuel Gas Cooker")).toBe("home-living");
  });

  it("Canister Bagless Vacuum -> appliances", () => {
    expect(classifyProductTitleCategory("Canister Bagless Vacuum")).toBe("appliances");
  });
});

describe("classifyProductTitleCategory — false-positive protection (task section 6)", () => {
  it.each([
    ["TV Cabinet", "TV cabinet must not become electronics/TV"],
    ["Wooden TV Console Cabinet for Living Room", "furniture described with 'TV' must not match"],
    ["Washing Machine Cover Dust Proof", "an accessory cover must not become the appliance itself"],
    ["Vacuum Cleaner Replacement Filter", "a replacement part must not become the appliance itself"],
    ["Monitor Arm Dual Desk Mount", "a desk accessory must not become Computer Monitor"],
  ])('"%s" does not confidently match anything (%s)', (title) => {
    expect(classifyProductTitleCategory(title)).toBeUndefined();
  });
});

describe("classifyProductTitleCategory — normalization tolerance", () => {
  it("is case-insensitive", () => {
    expect(classifyProductTitleCategory("toshiba qled tv")).toBe("electronics");
    expect(classifyProductTitleCategory("TOSHIBA QLED TV")).toBe("electronics");
  });

  it("tolerates punctuation/quotes around dimensions", () => {
    expect(classifyProductTitleCategory('55" 4K Smart TV')).toBe("electronics");
  });

  it("returns undefined for an empty or blank title", () => {
    expect(classifyProductTitleCategory("")).toBeUndefined();
    expect(classifyProductTitleCategory("   ")).toBeUndefined();
  });

  it("never fabricates a match for a generic, family-less title", () => {
    expect(classifyProductTitleCategory("Special Offer Bundle Pack")).toBeUndefined();
  });
});

describe("classifyProductTitleCategory — does not map from brand alone (task section 4)", () => {
  it("a bare brand name with no product-family word matches nothing", () => {
    expect(classifyProductTitleCategory("Samsung")).toBeUndefined();
    expect(classifyProductTitleCategory("Samsung Malaysia Official Store")).toBeUndefined();
  });

  it("brand + family word still matches on the family evidence, not the brand", () => {
    expect(classifyProductTitleCategory("Samsung 55 inch QLED TV")).toBe("electronics");
    expect(classifyProductTitleCategory("Samsung Front Load Washing Machine")).toBe("appliances");
  });
});

describe("normalizeSourceCategoryLabel", () => {
  it("passes through an already-canonical slug", () => {
    expect(normalizeSourceCategoryLabel("electronics")).toBe("electronics");
  });

  it("maps a real-shaped Shopee category label", () => {
    expect(normalizeSourceCategoryLabel("Home Appliances")).toBe("appliances");
    expect(normalizeSourceCategoryLabel("Home & Living")).toBe("home-living");
    expect(normalizeSourceCategoryLabel("Mobile & Gadgets")).toBe("electronics");
    expect(normalizeSourceCategoryLabel("Women's Fashion")).toBe("fashion");
  });

  it("returns undefined for null/blank/unrecognized input", () => {
    expect(normalizeSourceCategoryLabel(null)).toBeUndefined();
    expect(normalizeSourceCategoryLabel(undefined)).toBeUndefined();
    expect(normalizeSourceCategoryLabel("")).toBeUndefined();
    expect(normalizeSourceCategoryLabel("Some Totally Unrelated Label 12345")).toBeUndefined();
  });
});

describe("resolveCanonicalProductCategory — priority order (task section 2)", () => {
  it("A: an existing valid category always wins, never re-evaluated", () => {
    const result = resolveCanonicalProductCategory({
      existingCategorySlug: "beauty",
      explicitCategorySlug: "electronics",
      title: "Toshiba QLED TV",
    });

    expect(result).toEqual({ slug: "beauty", source: "existing" });
  });

  it("B: an explicit categorySlug wins over source label and title when there's no existing one", () => {
    const result = resolveCanonicalProductCategory({
      explicitCategorySlug: "gaming",
      sourceCategoryLabel: "Home Appliances",
      title: "Toshiba QLED TV",
    });

    expect(result).toEqual({ slug: "gaming", source: "explicit" });
  });

  it("C: a source category label wins over title classification", () => {
    const result = resolveCanonicalProductCategory({
      sourceCategoryLabel: "Home Appliances",
      title: "Toshiba QLED TV",
    });

    expect(result).toEqual({ slug: "appliances", source: "source-category" });
  });

  it("D: falls back to title classification when nothing else is available", () => {
    const result = resolveCanonicalProductCategory({ title: "Toshiba QLED TV" });

    expect(result).toEqual({ slug: "electronics", source: "title-rule" });
  });

  it("E: resolves to null (never a default/Other category) when nothing confidently matches", () => {
    const result = resolveCanonicalProductCategory({ title: "Special Offer Bundle Pack" });

    expect(result).toEqual({ slug: null, source: "none" });
  });

  it("ignores an unrecognized explicit/existing slug rather than trusting garbage input", () => {
    const result = resolveCanonicalProductCategory({
      existingCategorySlug: "not-a-real-category",
      explicitCategorySlug: "also-fake",
      title: "Toshiba QLED TV",
    });

    expect(result).toEqual({ slug: "electronics", source: "title-rule" });
  });
});

describe("categoryNameForSlug", () => {
  it("returns the real category name from the actual taxonomy", () => {
    expect(categoryNameForSlug("electronics")).toBe("Electronics");
    expect(categoryNameForSlug("home-living")).toBe("Home & Living");
  });
});
