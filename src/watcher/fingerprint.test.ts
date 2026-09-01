import { describe, expect, it } from "vitest";

import { computeProductStateFingerprint, isCurrentFingerprintVersion, type FingerprintableProductState } from "./fingerprint";

function product(overrides: Partial<FingerprintableProductState> = {}): FingerprintableProductState {
  return {
    url: "https://www.example.com/product/a",
    currentPrice: 1999,
    referencePrice: null,
    discountPercent: null,
    availability: "in_stock",
    ...overrides,
  };
}

describe("computeProductStateFingerprint — versioned (task item 6)", () => {
  it("is prefixed with the current version", () => {
    expect(computeProductStateFingerprint([product()])).toMatch(/^v3:/);
  });

  it("is deterministic — the same product state always produces the same fingerprint", () => {
    const state = [product({ url: "https://www.example.com/product/a" }), product({ url: "https://www.example.com/product/b" })];

    expect(computeProductStateFingerprint(state)).toBe(computeProductStateFingerprint([...state]));
  });

  it("is insensitive to array/DOM ORDER (task item 5/15: reordered DOM -> unchanged)", () => {
    const a = product({ url: "https://www.example.com/product/a" });
    const b = product({ url: "https://www.example.com/product/b" });

    expect(computeProductStateFingerprint([a, b])).toBe(computeProductStateFingerprint([b, a]));
  });
});

describe("computeProductStateFingerprint — same URL, price DELTA (task item 5/15's core required scenario)", () => {
  it("changes when the SAME url's currentPrice drops", () => {
    const before = computeProductStateFingerprint([product({ currentPrice: 1999 })]);
    const after = computeProductStateFingerprint([product({ currentPrice: 1499 })]);

    expect(before).not.toBe(after);
  });

  it("changes when the SAME url's currentPrice rises", () => {
    const before = computeProductStateFingerprint([product({ currentPrice: 1499 })]);
    const after = computeProductStateFingerprint([product({ currentPrice: 1999 })]);

    expect(before).not.toBe(after);
  });

  it("stays the same when url and every field are identical (same links/same prices -> unchanged)", () => {
    const a = computeProductStateFingerprint([product({ currentPrice: 1999, availability: "in_stock" })]);
    const b = computeProductStateFingerprint([product({ currentPrice: 1999, availability: "in_stock" })]);

    expect(a).toBe(b);
  });
});

describe("computeProductStateFingerprint — same URL, DISCOUNT delta (v3's own core scenario: price-hidden deal hubs)", () => {
  it("changes when the SAME url's discountPercent changes, even with currentPrice/referencePrice both null (Senheng's real card shape)", () => {
    const before = computeProductStateFingerprint([product({ currentPrice: null, referencePrice: null, discountPercent: 17 })]);
    const after = computeProductStateFingerprint([product({ currentPrice: null, referencePrice: null, discountPercent: 28 })]);

    expect(before).not.toBe(after);
  });

  it("stays the same when url, price, and discount are all identical", () => {
    const a = computeProductStateFingerprint([product({ currentPrice: null, referencePrice: null, discountPercent: 17 })]);
    const b = computeProductStateFingerprint([product({ currentPrice: null, referencePrice: null, discountPercent: 17 })]);

    expect(a).toBe(b);
  });
});

describe("computeProductStateFingerprint — URL set changes", () => {
  it("changes when a new product is added", () => {
    const before = computeProductStateFingerprint([product({ url: "https://www.example.com/product/a" })]);
    const after = computeProductStateFingerprint([
      product({ url: "https://www.example.com/product/a" }),
      product({ url: "https://www.example.com/product/b" }),
    ]);

    expect(before).not.toBe(after);
  });

  it("changes when a product is removed", () => {
    const before = computeProductStateFingerprint([
      product({ url: "https://www.example.com/product/a" }),
      product({ url: "https://www.example.com/product/b" }),
    ]);
    const after = computeProductStateFingerprint([product({ url: "https://www.example.com/product/a" })]);

    expect(before).not.toBe(after);
  });

  it("never throws on an empty product list", () => {
    expect(() => computeProductStateFingerprint([])).not.toThrow();
  });
});

describe("isCurrentFingerprintVersion — safe re-baselining across algorithm versions (task item 6)", () => {
  it("is true only for a v3-prefixed fingerprint", () => {
    expect(isCurrentFingerprintVersion(computeProductStateFingerprint([product()]))).toBe(true);
  });

  it("is false for null (never checked before)", () => {
    expect(isCurrentFingerprintVersion(null)).toBe(false);
  });

  it("is false for a bare, unprefixed V1-style hex hash (old fingerprint version -> treated as baseline, no storm)", () => {
    expect(isCurrentFingerprintVersion("1a2b3c4d")).toBe(false);
  });

  it("is false for a stored V2 fingerprint — a V2->V3 upgrade re-baselines safely, never a false 'discount changed' storm", () => {
    expect(isCurrentFingerprintVersion("v2:1a2b3c4d")).toBe(false);
  });

  it("is false for an unrelated string", () => {
    expect(isCurrentFingerprintVersion("v1:1a2b3c4d")).toBe(false);
  });
});
