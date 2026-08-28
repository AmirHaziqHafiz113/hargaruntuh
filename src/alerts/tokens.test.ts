import { describe, expect, it } from "vitest";

import { generateAlertToken, hashAlertToken, timingSafeEqualHex } from "./tokens";

describe("generateAlertToken — secure token generation", () => {
  it("produces a URL-safe string (no +, /, or = characters)", () => {
    const token = generateAlertToken();

    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("produces a high-entropy token of consistent length", () => {
    const token = generateAlertToken();

    // 32 raw bytes base64url-encoded, unpadded, is 43 characters.
    expect(token.length).toBe(43);
  });

  it("is not predictable — 100 consecutive calls never repeat", () => {
    const tokens = new Set(Array.from({ length: 100 }, () => generateAlertToken()));

    expect(tokens.size).toBe(100);
  });
});

describe("hashAlertToken — hashing", () => {
  it("is deterministic for the same input", async () => {
    const token = generateAlertToken();

    expect(await hashAlertToken(token)).toBe(await hashAlertToken(token));
  });

  it("produces different hashes for different tokens", async () => {
    expect(await hashAlertToken("token-a")).not.toBe(await hashAlertToken("token-b"));
  });

  it("produces a 64-character lowercase hex string (SHA-256)", async () => {
    const hash = await hashAlertToken("some-token");

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("never reproduces the raw token in its output", async () => {
    const token = "super-secret-raw-token-value";
    const hash = await hashAlertToken(token);

    expect(hash).not.toContain(token);
  });
});

describe("timingSafeEqualHex — constant-time comparison", () => {
  it("returns true for identical strings", () => {
    expect(timingSafeEqualHex("abcd1234", "abcd1234")).toBe(true);
  });

  it("returns false for a single differing character", () => {
    expect(timingSafeEqualHex("abcd1234", "abcd1235")).toBe(false);
  });

  it("returns false for strings of different lengths", () => {
    expect(timingSafeEqualHex("abcd", "abcdef")).toBe(false);
  });

  it("returns true for two empty strings", () => {
    expect(timingSafeEqualHex("", "")).toBe(true);
  });
});
