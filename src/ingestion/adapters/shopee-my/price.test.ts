import { describe, expect, it } from "vitest";

import { parseMyrAmount, parseOptionalMyrAmount } from "./price";

describe("parseMyrAmount", () => {
  it("passes a clean finite number through unchanged", () => {
    expect(parseMyrAmount(129.9)).toBe(129.9);
  });

  it("parses a plain numeric string", () => {
    expect(parseMyrAmount("129.90")).toBe(129.9);
  });

  it("strips an RM prefix and thousands separators", () => {
    expect(parseMyrAmount("RM 1,299.00")).toBe(1299);
  });

  it("strips a lowercase rm and mixed spacing", () => {
    expect(parseMyrAmount("rm1,234.50")).toBe(1234.5);
  });

  it("passes a negative numeric string through as a negative number — rejecting it is validateListing's job, not this parser's", () => {
    expect(parseMyrAmount("-49.90")).toBe(-49.9);
  });

  it("returns NaN for a non-numeric string", () => {
    expect(Number.isNaN(parseMyrAmount("abc"))).toBe(true);
  });

  it("returns NaN for a blank string", () => {
    expect(Number.isNaN(parseMyrAmount("   "))).toBe(true);
  });

  it("returns NaN for null/undefined/object input", () => {
    expect(Number.isNaN(parseMyrAmount(null))).toBe(true);
    expect(Number.isNaN(parseMyrAmount(undefined))).toBe(true);
    expect(Number.isNaN(parseMyrAmount({}))).toBe(true);
  });
});

describe("parseOptionalMyrAmount", () => {
  it("treats null/undefined as genuinely absent", () => {
    expect(parseOptionalMyrAmount(null)).toBeUndefined();
    expect(parseOptionalMyrAmount(undefined)).toBeUndefined();
  });

  it("treats a blank string as genuinely absent", () => {
    expect(parseOptionalMyrAmount("   ")).toBeUndefined();
  });

  it("parses a present, valid value", () => {
    expect(parseOptionalMyrAmount("RM 249.00")).toBe(249);
  });

  it("does NOT silently drop a present-but-garbled value — it still becomes NaN, not undefined", () => {
    const result = parseOptionalMyrAmount("not-a-price");

    expect(result).not.toBeUndefined();
    expect(Number.isNaN(result)).toBe(true);
  });
});
