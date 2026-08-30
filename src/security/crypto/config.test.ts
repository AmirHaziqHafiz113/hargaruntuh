import { describe, expect, it } from "vitest";

import { isSocialTokenEncryptionConfigured } from "./config";

function validKeyBase64(): string {
  const bytes = new Uint8Array(32).fill(7);
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
}

describe("isSocialTokenEncryptionConfigured — key missing", () => {
  it("is false when unset", () => {
    expect(isSocialTokenEncryptionConfigured({})).toBe(false);
  });

  it("is false for a blank/whitespace-only value", () => {
    expect(isSocialTokenEncryptionConfigured({ SOCIAL_TOKEN_ENCRYPTION_KEY: "   " })).toBe(false);
  });
});

describe("isSocialTokenEncryptionConfigured — key malformed", () => {
  it("is false for a value that is not valid base64", () => {
    expect(isSocialTokenEncryptionConfigured({ SOCIAL_TOKEN_ENCRYPTION_KEY: "not valid base64 !!!" })).toBe(false);
  });

  it("is false for a key that decodes to the wrong byte length", () => {
    const shortKey = btoa("too-short");

    expect(isSocialTokenEncryptionConfigured({ SOCIAL_TOKEN_ENCRYPTION_KEY: shortKey })).toBe(false);
  });
});

describe("isSocialTokenEncryptionConfigured — key present and valid", () => {
  it("is true for a 32-byte base64-encoded key", () => {
    expect(isSocialTokenEncryptionConfigured({ SOCIAL_TOKEN_ENCRYPTION_KEY: validKeyBase64() })).toBe(true);
  });

  it("is false today in this real environment — no key is configured anywhere in this codebase", () => {
    expect(isSocialTokenEncryptionConfigured()).toBe(false);
  });
});
