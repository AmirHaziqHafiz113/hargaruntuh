import { describe, expect, it } from "vitest";

import { getTurnstileSiteKey, isTurnstileConfigured } from "./config";

describe("isTurnstileConfigured", () => {
  it("is false when the site key is absent", () => {
    expect(isTurnstileConfigured({})).toBe(false);
  });

  it("is false when the site key is an empty string", () => {
    expect(isTurnstileConfigured({ TURNSTILE_SITE_KEY: "" })).toBe(false);
  });

  it("is false when the site key is only whitespace", () => {
    expect(isTurnstileConfigured({ TURNSTILE_SITE_KEY: "   " })).toBe(false);
  });

  it("is true when a non-empty site key is present", () => {
    expect(isTurnstileConfigured({ TURNSTILE_SITE_KEY: "1x00000000000000000000AA" })).toBe(true);
  });

  it("does not depend on NODE_ENV at all", () => {
    expect(isTurnstileConfigured({ NODE_ENV: "production" })).toBe(false);
    expect(isTurnstileConfigured({ NODE_ENV: "development", TURNSTILE_SITE_KEY: "key" })).toBe(true);
  });
});

describe("getTurnstileSiteKey", () => {
  it("returns null when unset", () => {
    expect(getTurnstileSiteKey({})).toBeNull();
  });

  it("returns null when blank", () => {
    expect(getTurnstileSiteKey({ TURNSTILE_SITE_KEY: "   " })).toBeNull();
  });

  it("returns the trimmed key when present", () => {
    expect(getTurnstileSiteKey({ TURNSTILE_SITE_KEY: "  1x00000000000000000000AA  " })).toBe(
      "1x00000000000000000000AA"
    );
  });
});
