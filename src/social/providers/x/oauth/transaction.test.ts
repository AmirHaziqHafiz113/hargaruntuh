import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  decodeXOAuthTransaction,
  encodeXOAuthTransaction,
  timingSafeEqualString,
  X_OAUTH_TRANSACTION_COOKIE_PATH,
  xOAuthTransactionCookieOptions,
  X_OAUTH_TRANSACTION_TTL_MS,
} from "./transaction";

function validKeyBase64(): string {
  const bytes = new Uint8Array(32).fill(9);
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
}

beforeEach(() => {
  vi.stubEnv("SOCIAL_TOKEN_ENCRYPTION_KEY", validKeyBase64());
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("encodeXOAuthTransaction/decodeXOAuthTransaction — valid cookie", () => {
  it("round-trips state and codeVerifier", async () => {
    const encoded = await encodeXOAuthTransaction({ state: "state-1", codeVerifier: "verifier-1" });

    expect(encoded).not.toBeNull();

    const decoded = await decodeXOAuthTransaction(encoded as string);

    expect(decoded).toEqual({ ok: true, state: "state-1", codeVerifier: "verifier-1" });
  });
});

describe("decodeXOAuthTransaction — tampered cookie rejected", () => {
  it("rejects a cookie value with a flipped character", async () => {
    const encoded = await encodeXOAuthTransaction({ state: "state-1", codeVerifier: "verifier-1" });

    // Flip a character in the MIDDLE of the ciphertext, not the last one —
    // the very last base64url character of an authenticated ciphertext can
    // sometimes encode only padding bits (discarded on decode), which
    // would make this test non-deterministic. A middle character always
    // falls within real ciphertext/tag data.
    const value = encoded as string;
    const midpoint = Math.floor(value.length / 2);
    const tampered = value.slice(0, midpoint) + (value[midpoint] === "A" ? "B" : "A") + value.slice(midpoint + 1);

    const decoded = await decodeXOAuthTransaction(tampered);

    expect(decoded).toEqual({ ok: false, reason: "malformed" });
  });
});

describe("decodeXOAuthTransaction — expired transaction rejected", () => {
  it("rejects a transaction older than the TTL", async () => {
    const issuedAt = new Date("2026-08-29T12:00:00.000Z");
    const encoded = await encodeXOAuthTransaction({ state: "state-1", codeVerifier: "verifier-1" }, issuedAt);

    const justAfterExpiry = new Date(issuedAt.getTime() + X_OAUTH_TRANSACTION_TTL_MS + 1000);
    const decoded = await decodeXOAuthTransaction(encoded as string, justAfterExpiry);

    expect(decoded).toEqual({ ok: false, reason: "expired" });
  });

  it("accepts a transaction just under the TTL", async () => {
    const issuedAt = new Date("2026-08-29T12:00:00.000Z");
    const encoded = await encodeXOAuthTransaction({ state: "state-1", codeVerifier: "verifier-1" }, issuedAt);

    const justBeforeExpiry = new Date(issuedAt.getTime() + X_OAUTH_TRANSACTION_TTL_MS - 1000);
    const decoded = await decodeXOAuthTransaction(encoded as string, justBeforeExpiry);

    expect(decoded.ok).toBe(true);
  });
});

describe("decodeXOAuthTransaction — missing/malformed input", () => {
  it("reports 'missing' for undefined", async () => {
    expect(await decodeXOAuthTransaction(undefined)).toEqual({ ok: false, reason: "missing" });
  });

  it("reports 'missing' for an empty string", async () => {
    expect(await decodeXOAuthTransaction("")).toEqual({ ok: false, reason: "missing" });
  });

  it("reports 'malformed' for a value that doesn't decrypt to valid JSON", async () => {
    expect(await decodeXOAuthTransaction("v1:not:a-real-envelope")).toEqual({ ok: false, reason: "malformed" });
  });
});

describe("decodeXOAuthTransaction — encryption unavailable", () => {
  it("reports 'malformed' when SOCIAL_TOKEN_ENCRYPTION_KEY is unset at decode time", async () => {
    const encoded = await encodeXOAuthTransaction({ state: "state-1", codeVerifier: "verifier-1" });

    vi.stubEnv("SOCIAL_TOKEN_ENCRYPTION_KEY", undefined);

    expect(await decodeXOAuthTransaction(encoded as string)).toEqual({ ok: false, reason: "malformed" });
  });

  it("encodeXOAuthTransaction returns null when encryption is unavailable", async () => {
    vi.stubEnv("SOCIAL_TOKEN_ENCRYPTION_KEY", undefined);

    expect(await encodeXOAuthTransaction({ state: "state-1", codeVerifier: "verifier-1" })).toBeNull();
  });
});

describe("timingSafeEqualString", () => {
  it("returns true for identical strings", () => {
    expect(timingSafeEqualString("abc123", "abc123")).toBe(true);
  });

  it("returns false for a mismatched value of the same length", () => {
    expect(timingSafeEqualString("abc123", "abc124")).toBe(false);
  });

  it("returns false for different lengths", () => {
    expect(timingSafeEqualString("short", "a-much-longer-value")).toBe(false);
  });

  it("returns false when comparing empty against non-empty", () => {
    expect(timingSafeEqualString("", "x")).toBe(false);
  });
});

describe("xOAuthTransactionCookieOptions", () => {
  it("is httpOnly, sameSite=lax, and scoped to the callback path", () => {
    const options = xOAuthTransactionCookieOptions({ NODE_ENV: "development" } as NodeJS.ProcessEnv);

    expect(options.httpOnly).toBe(true);
    expect(options.sameSite).toBe("lax");
    expect(options.path).toBe(X_OAUTH_TRANSACTION_COOKIE_PATH);
  });

  it("is secure in production", () => {
    expect(xOAuthTransactionCookieOptions({ NODE_ENV: "production" } as NodeJS.ProcessEnv).secure).toBe(true);
  });

  it("is not marked secure outside production (so it still works over the local dev loopback)", () => {
    expect(xOAuthTransactionCookieOptions({ NODE_ENV: "development" } as NodeJS.ProcessEnv).secure).toBe(false);
  });

  it("has a maxAge matching the transaction TTL, in seconds", () => {
    const options = xOAuthTransactionCookieOptions({ NODE_ENV: "development" } as NodeJS.ProcessEnv);

    expect(options.maxAge).toBe(X_OAUTH_TRANSACTION_TTL_MS / 1000);
  });
});
