import { describe, expect, it } from "vitest";

import { computeWatchFingerprint } from "./fingerprint";

describe("computeWatchFingerprint", () => {
  it("is deterministic — the same link set always produces the same fingerprint", () => {
    const links = ["https://www.example.com/product/a", "https://www.example.com/product/b"];

    expect(computeWatchFingerprint(links)).toBe(computeWatchFingerprint([...links]));
  });

  it("is insensitive to link ORDER — order on the page must never cause a false 'changed'", () => {
    const a = computeWatchFingerprint(["https://www.example.com/product/a", "https://www.example.com/product/b"]);
    const b = computeWatchFingerprint(["https://www.example.com/product/b", "https://www.example.com/product/a"]);

    expect(a).toBe(b);
  });

  it("is insensitive to duplicate entries", () => {
    const a = computeWatchFingerprint(["https://www.example.com/product/a"]);
    const b = computeWatchFingerprint(["https://www.example.com/product/a", "https://www.example.com/product/a"]);

    expect(a).toBe(b);
  });

  it("changes when the link SET changes (a product added)", () => {
    const before = computeWatchFingerprint(["https://www.example.com/product/a"]);
    const after = computeWatchFingerprint(["https://www.example.com/product/a", "https://www.example.com/product/b"]);

    expect(before).not.toBe(after);
  });

  it("changes when the link SET changes (a product removed)", () => {
    const before = computeWatchFingerprint(["https://www.example.com/product/a", "https://www.example.com/product/b"]);
    const after = computeWatchFingerprint(["https://www.example.com/product/a"]);

    expect(before).not.toBe(after);
  });

  it("never throws on an empty link list", () => {
    expect(() => computeWatchFingerprint([])).not.toThrow();
  });
});
