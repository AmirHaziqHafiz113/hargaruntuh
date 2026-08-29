import { describe, expect, it } from "vitest";

import { isAutomaticSocialGenerationEnabled } from "./feature-flag";

describe("isAutomaticSocialGenerationEnabled", () => {
  it("is false when unset", () => {
    expect(isAutomaticSocialGenerationEnabled({})).toBe(false);
  });

  it("is false for any value other than the exact string 'true'", () => {
    expect(isAutomaticSocialGenerationEnabled({ AUTOMATIC_SOCIAL_GENERATION_ENABLED: "1" })).toBe(false);
    expect(isAutomaticSocialGenerationEnabled({ AUTOMATIC_SOCIAL_GENERATION_ENABLED: "TRUE" })).toBe(false);
    expect(isAutomaticSocialGenerationEnabled({ AUTOMATIC_SOCIAL_GENERATION_ENABLED: "yes" })).toBe(false);
    expect(isAutomaticSocialGenerationEnabled({ AUTOMATIC_SOCIAL_GENERATION_ENABLED: "" })).toBe(false);
  });

  it("is true only for the exact string 'true'", () => {
    expect(isAutomaticSocialGenerationEnabled({ AUTOMATIC_SOCIAL_GENERATION_ENABLED: "true" })).toBe(true);
  });

  it("does not depend on NODE_ENV at all", () => {
    expect(isAutomaticSocialGenerationEnabled({ NODE_ENV: "production" })).toBe(false);
    expect(
      isAutomaticSocialGenerationEnabled({ NODE_ENV: "development", AUTOMATIC_SOCIAL_GENERATION_ENABLED: "true" })
    ).toBe(true);
  });

  it("defaults to disabled when called with no arguments (real process.env, never set to true anywhere in this codebase)", () => {
    expect(isAutomaticSocialGenerationEnabled()).toBe(false);
  });
});
