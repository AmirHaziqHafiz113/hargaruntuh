import { describe, expect, it } from "vitest";

import { bucketCountry, normalizeCountryCode, resolveVisitorCountry } from "./country";

describe("normalizeCountryCode", () => {
  it("uppercases a lowercase code", () => {
    expect(normalizeCountryCode("cn")).toBe("CN");
  });

  it("returns null for missing/empty input", () => {
    expect(normalizeCountryCode(null)).toBeNull();
    expect(normalizeCountryCode(undefined)).toBeNull();
    expect(normalizeCountryCode("")).toBeNull();
  });

  it("returns null for malformed input", () => {
    expect(normalizeCountryCode("malaysia")).toBeNull();
    expect(normalizeCountryCode("M")).toBeNull();
    expect(normalizeCountryCode("123")).toBeNull();
    expect(normalizeCountryCode("M1")).toBeNull();
  });
});

describe("bucketCountry", () => {
  it("buckets CN", () => {
    expect(bucketCountry("CN")).toBe("CN");
    expect(bucketCountry("cn")).toBe("CN");
  });

  it("buckets MY", () => {
    expect(bucketCountry("MY")).toBe("MY");
    expect(bucketCountry("my")).toBe("MY");
  });

  it("buckets every other real country to OTHER", () => {
    expect(bucketCountry("US")).toBe("OTHER");
    expect(bucketCountry("SG")).toBe("OTHER");
    expect(bucketCountry("GB")).toBe("OTHER");
  });

  it("buckets missing/malformed/unknown to OTHER", () => {
    expect(bucketCountry(null)).toBe("OTHER");
    expect(bucketCountry(undefined)).toBe("OTHER");
    expect(bucketCountry("")).toBe("OTHER");
    expect(bucketCountry("XX")).toBe("OTHER");
    expect(bucketCountry("T1")).toBe("OTHER");
    expect(bucketCountry("Malaysia")).toBe("OTHER");
  });
});

function headersFrom(values: Record<string, string>): { get(name: string): string | null } {
  const lowered = new Map(Object.entries(values).map(([key, value]) => [key.toLowerCase(), value]));

  return {
    get(name: string) {
      return lowered.get(name.toLowerCase()) ?? null;
    },
  };
}

describe("resolveVisitorCountry", () => {
  it("uses CF-IPCountry in production, case-insensitively", () => {
    expect(resolveVisitorCountry(headersFrom({ "CF-IPCountry": "CN" }), false)).toBe("CN");
  });

  it("ignores the dev override header outside development", () => {
    const headers = headersFrom({ "CF-IPCountry": "MY", "x-cheapskit-dev-country": "CN" });

    expect(resolveVisitorCountry(headers, false)).toBe("MY");
  });

  it("honors the dev override header only in development", () => {
    const headers = headersFrom({ "CF-IPCountry": "MY", "x-cheapskit-dev-country": "CN" });

    expect(resolveVisitorCountry(headers, true)).toBe("CN");
  });

  it("falls back to CF-IPCountry in development when no override is present", () => {
    const headers = headersFrom({ "CF-IPCountry": "CN" });

    expect(resolveVisitorCountry(headers, true)).toBe("CN");
  });

  it("falls back to OTHER when no header is present at all (local dev with no override)", () => {
    expect(resolveVisitorCountry(headersFrom({}), true)).toBe("OTHER");
    expect(resolveVisitorCountry(headersFrom({}), false)).toBe("OTHER");
  });
});
