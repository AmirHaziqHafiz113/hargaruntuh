import { describe, expect, it } from "vitest";

import { DEFAULT_DEEPSEEK_BASE_URL, DEFAULT_DEEPSEEK_MODEL, getDeepSeekConfig, isDeepSeekConfigured } from "./config";

describe("isDeepSeekConfigured / getDeepSeekConfig — nothing set", () => {
  it("is false/null when no API key is present", () => {
    expect(isDeepSeekConfigured({})).toBe(false);
    expect(getDeepSeekConfig({})).toBeNull();
  });

  it("is false/null for an empty/whitespace-only key", () => {
    expect(isDeepSeekConfigured({ DEEPSEEK_API_KEY: "   " })).toBe(false);
    expect(getDeepSeekConfig({ DEEPSEEK_API_KEY: "" })).toBeNull();
  });
});

describe("isDeepSeekConfigured / getDeepSeekConfig — key present", () => {
  it("is true/non-null with defaults applied when only the key is set", () => {
    expect(isDeepSeekConfigured({ DEEPSEEK_API_KEY: "k" })).toBe(true);
    expect(getDeepSeekConfig({ DEEPSEEK_API_KEY: "k" })).toEqual({
      apiKey: "k",
      model: DEFAULT_DEEPSEEK_MODEL,
      baseUrl: DEFAULT_DEEPSEEK_BASE_URL,
    });
  });

  it("honors overridden model/base URL", () => {
    expect(getDeepSeekConfig({ DEEPSEEK_API_KEY: "k", DEEPSEEK_MODEL: "custom-model", DEEPSEEK_BASE_URL: "https://custom.example" })).toEqual({
      apiKey: "k",
      model: "custom-model",
      baseUrl: "https://custom.example",
    });
  });
});

describe("isDeepSeekConfigured — real environment", () => {
  it("is false today unless an operator has actually set DEEPSEEK_API_KEY", () => {
    // Mirrors src/social/providers/x/config.test.ts's own "real environment" check —
    // the key must never be hard-coded or defaulted anywhere in this repo.
    if (!process.env.DEEPSEEK_API_KEY) {
      expect(isDeepSeekConfigured()).toBe(false);
    }
  });
});
