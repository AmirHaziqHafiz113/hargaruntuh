import { describe, expect, it } from "vitest";

import { mapShopeeCategoryToSlug } from "./category-map";

describe("mapShopeeCategoryToSlug", () => {
  it("passes an already-known Cheapskit slug through unchanged", () => {
    expect(mapShopeeCategoryToSlug("electronics")).toBe("electronics");
  });

  it("maps a Shopee-style label via keyword match", () => {
    expect(mapShopeeCategoryToSlug("Mobile Phones & Gadgets")).toBe("electronics");
    expect(mapShopeeCategoryToSlug("Air Fryers & Small Appliances")).toBe("appliances");
    expect(mapShopeeCategoryToSlug("Health & Beauty")).toBe("beauty");
    expect(mapShopeeCategoryToSlug("Babies & Kids")).toBe("baby-kids");
  });

  it("returns undefined for an unrecognized category rather than guessing", () => {
    expect(mapShopeeCategoryToSlug("Totally Unrelated Bucket")).toBeUndefined();
  });

  it("returns undefined for undefined or blank input", () => {
    expect(mapShopeeCategoryToSlug(undefined)).toBeUndefined();
    expect(mapShopeeCategoryToSlug("   ")).toBeUndefined();
  });
});
