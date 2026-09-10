import { describe, expect, it } from "vitest";

import { resolveClickCountryCode } from "./country";

function headers(values: Record<string, string>) {
  return { get: (name: string) => values[name.toLowerCase()] ?? null };
}

describe("resolveClickCountryCode", () => {
  it("prefers the trusted x-cheapskit-country header when present", () => {
    expect(resolveClickCountryCode(headers({ "x-cheapskit-country": "MY", "cf-ipcountry": "SG" }))).toBe("MY");
  });

  it("falls back to the raw cf-ipcountry header when the trusted one is absent", () => {
    expect(resolveClickCountryCode(headers({ "cf-ipcountry": "SG" }))).toBe("SG");
  });

  it("returns null when neither header is present — never guessed", () => {
    expect(resolveClickCountryCode(headers({}))).toBeNull();
  });

  it("returns null for a malformed value (not exactly two letters)", () => {
    expect(resolveClickCountryCode(headers({ "cf-ipcountry": "XX1" }))).toBeNull();
  });

  it("normalizes to uppercase", () => {
    expect(resolveClickCountryCode(headers({ "cf-ipcountry": "my" }))).toBe("MY");
  });
});
