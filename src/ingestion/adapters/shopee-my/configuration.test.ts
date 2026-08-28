import { afterEach, describe, expect, it, vi } from "vitest";

import { checkShopeeMyConfiguration } from "./configuration";

const ORIGINAL_SHOPEE_MY_PROVIDER = process.env.SHOPEE_MY_PROVIDER;

afterEach(() => {
  vi.stubEnv("SHOPEE_MY_PROVIDER", ORIGINAL_SHOPEE_MY_PROVIDER);
});

describe("checkShopeeMyConfiguration", () => {
  it("reports not configured, naming the missing variable, when SHOPEE_MY_PROVIDER is unset — the real state today", () => {
    vi.stubEnv("SHOPEE_MY_PROVIDER", undefined);

    const result = checkShopeeMyConfiguration();

    expect(result).toEqual({ configured: false, missing: ["SHOPEE_MY_PROVIDER"] });
  });

  it("reports configured once SHOPEE_MY_PROVIDER is set — no value is echoed back, only the boolean", () => {
    vi.stubEnv("SHOPEE_MY_PROVIDER", "official-api");

    const result = checkShopeeMyConfiguration();

    expect(result).toEqual({ configured: true });
    expect(JSON.stringify(result)).not.toContain("official-api");
  });
});
