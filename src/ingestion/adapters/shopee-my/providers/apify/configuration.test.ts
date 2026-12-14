import { describe, expect, it } from "vitest";

import { loadApifyShopeeConfig, missingApifyEnvVars, parseFetchDetail, parseMaxProducts } from "./configuration";

describe("Apify configuration", () => {
  it("applies the documented defaults", () => {
    expect(loadApifyShopeeConfig({ APIFY_API_TOKEN: "t" })).toEqual({
      apiToken: "t",
      actorId: "xtracto~shopee-search",
      maxProducts: 10,
      fetchDetail: false,
      keyword: undefined,
    });
  });

  it("reads overrides, but never allows more than the 10-product ceiling", () => {
    const config = loadApifyShopeeConfig({
      APIFY_API_TOKEN: "t",
      APIFY_ACTOR_ID: "me~actor",
      APIFY_MAX_PRODUCTS: "50",
      APIFY_FETCH_DETAIL: "true",
      APIFY_SEARCH_KEYWORD: " earbuds ",
    });

    expect(config).toMatchObject({ actorId: "me~actor", maxProducts: 10, fetchDetail: true, keyword: "earbuds" });
    expect(parseMaxProducts("3")).toBe(3);
    expect(parseMaxProducts("0")).toBe(10);
    expect(parseMaxProducts("abc")).toBe(10);
    expect(parseFetchDetail("1")).toBe(true);
    expect(parseFetchDetail("no")).toBe(false);
  });

  it("names only the missing variable, never a value, when the token is absent", () => {
    expect(missingApifyEnvVars({})).toEqual(["APIFY_API_TOKEN"]);
    expect(() => loadApifyShopeeConfig({ APIFY_API_TOKEN: "  " })).toThrow(/APIFY_API_TOKEN/);
  });
});
