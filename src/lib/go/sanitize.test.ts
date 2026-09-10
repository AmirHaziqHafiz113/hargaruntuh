import { describe, expect, it } from "vitest";

import { ALLOWED_CLICK_SOURCES, sanitizeSource } from "./sanitize";

describe("sanitizeSource (G/H)", () => {
  it("G: passes through every allow-listed value, lowercased", () => {
    for (const source of ALLOWED_CLICK_SOURCES) {
      expect(sanitizeSource(source)).toBe(source);
      expect(sanitizeSource(source.toUpperCase())).toBe(source);
    }
  });

  it("H: normalizes an unrecognized non-empty value to 'other'", () => {
    expect(sanitizeSource("tiktok")).toBe("other");
    expect(sanitizeSource("newsletter")).toBe("other");
  });

  it("H: null/empty/whitespace-only stays null — distinct from an explicit 'other'", () => {
    expect(sanitizeSource(null)).toBeNull();
    expect(sanitizeSource("")).toBeNull();
    expect(sanitizeSource("   ")).toBeNull();
  });

  it("H: an implausibly long value is discarded entirely (null), never dignified as 'other'", () => {
    expect(sanitizeSource("x".repeat(500))).toBeNull();
  });

  it("trims surrounding whitespace before checking the allowlist", () => {
    expect(sanitizeSource("  x  ")).toBe("x");
  });
});
