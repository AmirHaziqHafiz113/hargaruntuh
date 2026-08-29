import { describe, expect, it } from "vitest";

import { isSocialPublishingEnabled } from "./feature-flag";

describe("isSocialPublishingEnabled", () => {
  it("is false when unset", () => {
    expect(isSocialPublishingEnabled({})).toBe(false);
  });

  it("is false for any value other than the exact string 'true'", () => {
    expect(isSocialPublishingEnabled({ SOCIAL_PUBLISHING_ENABLED: "1" })).toBe(false);
    expect(isSocialPublishingEnabled({ SOCIAL_PUBLISHING_ENABLED: "TRUE" })).toBe(false);
    expect(isSocialPublishingEnabled({ SOCIAL_PUBLISHING_ENABLED: "yes" })).toBe(false);
    expect(isSocialPublishingEnabled({ SOCIAL_PUBLISHING_ENABLED: "" })).toBe(false);
  });

  it("is true only for the exact string 'true'", () => {
    expect(isSocialPublishingEnabled({ SOCIAL_PUBLISHING_ENABLED: "true" })).toBe(true);
  });

  it("does not depend on NODE_ENV at all", () => {
    expect(isSocialPublishingEnabled({ NODE_ENV: "production" })).toBe(false);
    expect(isSocialPublishingEnabled({ NODE_ENV: "development", SOCIAL_PUBLISHING_ENABLED: "true" })).toBe(true);
  });

  it("defaults to disabled when called with no arguments (real process.env, never set to true anywhere in this codebase)", () => {
    expect(isSocialPublishingEnabled()).toBe(false);
  });
});
