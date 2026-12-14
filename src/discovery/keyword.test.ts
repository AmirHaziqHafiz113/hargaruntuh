import { describe, expect, it } from "vitest";

import { normalizeCategory, normalizeKeyword } from "./keyword";
import { SEED_TARGETS } from "./target-pool";

describe("normalizeKeyword", () => {
  it("normalises case/whitespace", () => {
    expect(normalizeKeyword("  Power   BANK ")).toBe("power bank");
  });

  it.each(["", "   ", "a".repeat(61), "power bank; drop table", "<script>", "https://evil.example", 42, null, undefined])("rejects %j", (value) => {
    expect(normalizeKeyword(value)).toBeNull();
  });

  it("accepts every seeded keyword unchanged (the pool is safe by its own gate)", () => {
    for (const seed of SEED_TARGETS) {
      expect(normalizeKeyword(seed.keyword)).toBe(seed.keyword);
    }
  });
});

describe("normalizeCategory", () => {
  it("accepts snake_case slugs and normalises spaces/hyphens", () => {
    expect(normalizeCategory("Home Appliances")).toBe("home_appliances");
    expect(normalizeCategory("personal-care")).toBe("personal_care");
  });

  it.each(["", "1abc", "a", "bad!cat", 5])("rejects %j", (value) => {
    expect(normalizeCategory(value)).toBeNull();
  });
});
