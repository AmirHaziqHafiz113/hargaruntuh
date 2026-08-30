import { describe, expect, it } from "vitest";

import { isXPublisherConfigured } from "./config";

function validKeyBase64(): string {
  const bytes = new Uint8Array(32).fill(3);
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
}

const ENCRYPTION_READY = { SOCIAL_TOKEN_ENCRYPTION_KEY: validKeyBase64() };

describe("isXPublisherConfigured — nothing set", () => {
  it("is false when nothing is set", () => {
    expect(isXPublisherConfigured({})).toBe(false);
  });
});

describe("isXPublisherConfigured — legacy static token path", () => {
  it("is true when X_ACCESS_TOKEN alone is a non-empty string", () => {
    expect(isXPublisherConfigured({ X_ACCESS_TOKEN: "some-token" })).toBe(true);
  });

  it("is false for an empty/whitespace-only X_ACCESS_TOKEN", () => {
    expect(isXPublisherConfigured({ X_ACCESS_TOKEN: "" })).toBe(false);
    expect(isXPublisherConfigured({ X_ACCESS_TOKEN: "   " })).toBe(false);
  });

  it("does not require OAuth app config or encryption when the legacy token is present", () => {
    expect(isXPublisherConfigured({ X_ACCESS_TOKEN: "some-token" })).toBe(true);
  });
});

describe("isXPublisherConfigured — durable OAuth prerequisite path", () => {
  it("is true when X_CLIENT_ID + X_CLIENT_SECRET + a valid encryption key are all present, even without a static token", () => {
    expect(isXPublisherConfigured({ X_CLIENT_ID: "id", X_CLIENT_SECRET: "secret", ...ENCRYPTION_READY })).toBe(true);
  });

  it("is false when the OAuth app config is present but encryption is not configured", () => {
    expect(isXPublisherConfigured({ X_CLIENT_ID: "id", X_CLIENT_SECRET: "secret" })).toBe(false);
  });

  it("is false when encryption is configured but the OAuth app config is incomplete", () => {
    expect(isXPublisherConfigured({ X_CLIENT_ID: "id", ...ENCRYPTION_READY })).toBe(false);
  });

  it("does not, on its own, mean a real OAuth connection has been completed — see getXConnectionSummary() for that", () => {
    // Same plausibility-only semantics as before: present config does not guarantee a token exists.
    expect(isXPublisherConfigured({ X_CLIENT_ID: "id", X_CLIENT_SECRET: "secret", ...ENCRYPTION_READY })).toBe(true);
  });
});

describe("isXPublisherConfigured — environment behavior", () => {
  it("does not depend on NODE_ENV", () => {
    expect(isXPublisherConfigured({ NODE_ENV: "production" })).toBe(false);
    expect(isXPublisherConfigured({ NODE_ENV: "production", X_ACCESS_TOKEN: "t" })).toBe(true);
  });

  it("is false today in this real environment — no credentials are configured anywhere in this codebase", () => {
    expect(isXPublisherConfigured()).toBe(false);
  });
});
