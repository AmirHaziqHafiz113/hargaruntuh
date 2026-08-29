import { describe, expect, it } from "vitest";

import { sanitizeEventMetadata, sanitizeEventSummary } from "./sanitize";

describe("sanitizeEventMetadata — allowlisted primitive values", () => {
  it("keeps string/number/boolean/null values unchanged", () => {
    const result = sanitizeEventMetadata({ a: "x", b: 42, c: true, d: false, e: null });

    expect(result).toEqual({ a: "x", b: 42, c: true, d: false, e: null });
  });

  it("drops nested objects and arrays entirely rather than stringifying them", () => {
    const result = sanitizeEventMetadata({ safe: "ok", nested: { inner: "x" }, list: [1, 2, 3] });

    expect(result).toEqual({ safe: "ok" });
  });

  it("drops function values", () => {
    const result = sanitizeEventMetadata({ safe: "ok", fn: () => "x" });

    expect(result).toEqual({ safe: "ok" });
  });

  it("drops non-finite numbers (NaN/Infinity)", () => {
    const result = sanitizeEventMetadata({ a: Number.NaN, b: Number.POSITIVE_INFINITY, c: 1 });

    expect(result).toEqual({ c: 1 });
  });

  it("returns {} for null/undefined/non-object input, never throwing", () => {
    expect(sanitizeEventMetadata(null)).toEqual({});
    expect(sanitizeEventMetadata(undefined)).toEqual({});
    // @ts-expect-error -- deliberately testing a malformed call
    expect(sanitizeEventMetadata("not an object")).toEqual({});
  });
});

describe("sanitizeEventMetadata — secret-like fields redacted", () => {
  it.each([
    "secret",
    "Secret",
    "apiSecret",
    "password",
    "passwd",
    "token",
    "authToken",
    "credential",
    "authorization",
    "apiKey",
    "api_key",
    "API-KEY",
    "privateKey",
    "private_key",
  ])("redacts a key named %s, never storing its value", (key) => {
    const result = sanitizeEventMetadata({ [key]: "super-secret-value-12345" });

    expect(result[key]).toBe("[redacted]");
    expect(JSON.stringify(result)).not.toContain("super-secret-value-12345");
  });

  it("does not redact an unrelated key merely for containing an innocuous substring", () => {
    const result = sanitizeEventMetadata({ sourceSlug: "shopee-my" });

    expect(result.sourceSlug).toBe("shopee-my");
  });

  it("keeps the key visible (so redaction is legible) while dropping only the value", () => {
    const result = sanitizeEventMetadata({ appSecret: "xyz" });

    expect(Object.keys(result)).toContain("appSecret");
    expect(result.appSecret).toBe("[redacted]");
  });
});

describe("sanitizeEventMetadata — size/length caps", () => {
  it("truncates a long string value", () => {
    const long = "a".repeat(1000);
    const result = sanitizeEventMetadata({ note: long });

    expect((result.note as string).length).toBeLessThan(1000);
    expect((result.note as string).endsWith("…")).toBe(true);
  });

  it("caps the number of surviving keys, keeping first-seen order", () => {
    const raw: Record<string, unknown> = {};
    for (let i = 0; i < 50; i += 1) {
      raw[`key${i}`] = i;
    }

    const result = sanitizeEventMetadata(raw);

    expect(Object.keys(result).length).toBeLessThanOrEqual(20);
    expect(result.key0).toBe(0);
  });
});

describe("sanitizeEventSummary", () => {
  it("trims surrounding whitespace", () => {
    expect(sanitizeEventSummary("  3 sources failed  ")).toBe("3 sources failed");
  });

  it("truncates an overly long summary", () => {
    const long = "x".repeat(1000);
    const result = sanitizeEventSummary(long);

    expect(result.length).toBeLessThan(1000);
    expect(result.endsWith("…")).toBe(true);
  });
});
