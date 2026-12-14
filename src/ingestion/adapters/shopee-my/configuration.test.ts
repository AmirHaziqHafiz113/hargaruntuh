import { afterEach, describe, expect, it, vi } from "vitest";

import { checkShopeeMyConfiguration } from "./configuration";

const ORIGINAL_SHOPEE_MY_PROVIDER = process.env.SHOPEE_MY_PROVIDER;
const ORIGINAL_APIFY_API_TOKEN = process.env.APIFY_API_TOKEN;

afterEach(() => {
  vi.stubEnv("SHOPEE_MY_PROVIDER", ORIGINAL_SHOPEE_MY_PROVIDER);
  vi.stubEnv("APIFY_API_TOKEN", ORIGINAL_APIFY_API_TOKEN);
});

describe("checkShopeeMyConfiguration", () => {
  it("reports not configured, naming the missing variable, when SHOPEE_MY_PROVIDER is unset — the real state today", () => {
    vi.stubEnv("SHOPEE_MY_PROVIDER", undefined);

    const result = checkShopeeMyConfiguration();

    expect(result).toEqual({ configured: false, missing: ["SHOPEE_MY_PROVIDER"] });
  });

  it("reports configured once SHOPEE_MY_PROVIDER is set — no value is echoed back, only the boolean", () => {
    vi.stubEnv("SHOPEE_MY_PROVIDER", "apify");
    vi.stubEnv("APIFY_API_TOKEN", "token-value");

    const result = checkShopeeMyConfiguration();

    expect(result).toEqual({ configured: true });
    expect(JSON.stringify(result)).not.toContain("token-value");
  });

  it("with SHOPEE_MY_PROVIDER=apify, requires APIFY_API_TOKEN and reports only its name", () => {
    vi.stubEnv("SHOPEE_MY_PROVIDER", "apify");
    vi.stubEnv("APIFY_API_TOKEN", undefined);

    expect(checkShopeeMyConfiguration()).toEqual({ configured: false, missing: ["APIFY_API_TOKEN"] });
  });

  it("reports an unsupported SHOPEE_MY_PROVIDER value as not configured, without echoing it", () => {
    vi.stubEnv("SHOPEE_MY_PROVIDER", "official-api");

    const result = checkShopeeMyConfiguration();

    expect(result).toEqual({ configured: false, missing: ["SHOPEE_MY_PROVIDER (unsupported value)"] });
    expect(JSON.stringify(result)).not.toContain("official-api");
  });
});
