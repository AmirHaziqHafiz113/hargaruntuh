import { describe, expect, it } from "vitest";

import { checkShopeeAffiliateOpenApiConfiguration, loadShopeeAffiliateOpenApiConfig } from "./configuration";

const FULL_ENV = {
  SHOPEE_AFFILIATE_API_ENDPOINT: "https://example.invalid/graphql",
  SHOPEE_AFFILIATE_APP_ID: "test-app-id",
  SHOPEE_AFFILIATE_SECRET: "test-secret",
};

describe("checkShopeeAffiliateOpenApiConfiguration — missing configuration", () => {
  it("reports unconfigured when the environment has none of the three variables", () => {
    const result = checkShopeeAffiliateOpenApiConfiguration({});

    expect(result).toEqual({
      configured: false,
      missing: ["SHOPEE_AFFILIATE_API_ENDPOINT", "SHOPEE_AFFILIATE_APP_ID", "SHOPEE_AFFILIATE_SECRET"],
    });
  });

  it("lists exactly the missing variables when only some are present", () => {
    const result = checkShopeeAffiliateOpenApiConfiguration({
      SHOPEE_AFFILIATE_API_ENDPOINT: "https://example.invalid/graphql",
    });

    expect(result).toEqual({
      configured: false,
      missing: ["SHOPEE_AFFILIATE_APP_ID", "SHOPEE_AFFILIATE_SECRET"],
    });
  });

  it("treats an empty string the same as absent", () => {
    const result = checkShopeeAffiliateOpenApiConfiguration({ ...FULL_ENV, SHOPEE_AFFILIATE_SECRET: "" });

    expect(result).toEqual({ configured: false, missing: ["SHOPEE_AFFILIATE_SECRET"] });
  });

  it("never includes a credential VALUE anywhere in its result — only variable names", () => {
    const result = checkShopeeAffiliateOpenApiConfiguration({});
    const serialized = JSON.stringify(result);

    expect(serialized).not.toContain("test-secret");
    expect(serialized).not.toContain(FULL_ENV.SHOPEE_AFFILIATE_SECRET);
  });
});

describe("checkShopeeAffiliateOpenApiConfiguration — fully configured", () => {
  it("reports configured: true once all three are present", () => {
    expect(checkShopeeAffiliateOpenApiConfiguration(FULL_ENV)).toEqual({ configured: true });
  });
});

describe("loadShopeeAffiliateOpenApiConfig", () => {
  it("throws when configuration is incomplete, never returning a partial config", () => {
    expect(() => loadShopeeAffiliateOpenApiConfig({})).toThrow(/not configured/i);
  });

  it("throws a message naming only the missing variable, never a secret value", () => {
    expect(() => loadShopeeAffiliateOpenApiConfig({})).toThrow(/SHOPEE_AFFILIATE_API_ENDPOINT/);
  });

  it("returns the three values once fully configured", () => {
    const config = loadShopeeAffiliateOpenApiConfig(FULL_ENV);

    expect(config).toEqual({
      endpoint: "https://example.invalid/graphql",
      appId: "test-app-id",
      secret: "test-secret",
    });
  });
});
