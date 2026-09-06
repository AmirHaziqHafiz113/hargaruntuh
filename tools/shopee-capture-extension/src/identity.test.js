import { describe, expect, it } from "vitest";

import { extractShopeeIdentityFromUrl } from "./identity";

describe("extractShopeeIdentityFromUrl", () => {
  it("extracts identity from the canonical -i.{shopId}.{itemId} path", () => {
    expect(extractShopeeIdentityFromUrl("https://shopee.com.my/Haier-Washer-i.123.456")).toEqual({
      shopId: "123",
      itemId: "456",
    });
  });

  it("extracts identity from the /opaanlp/{shopId}/{itemId} path", () => {
    expect(extractShopeeIdentityFromUrl("https://shopee.com.my/opaanlp/1782513713/42534045317")).toEqual({
      shopId: "1782513713",
      itemId: "42534045317",
    });
  });

  it("extracts identity from itemid/shopid query parameters", () => {
    expect(extractShopeeIdentityFromUrl("https://shopee.com.my/product?shopid=555&itemid=666")).toEqual({
      shopId: "555",
      itemId: "666",
    });
  });

  it("returns null for a page with no identifiable Shopee product id", () => {
    expect(extractShopeeIdentityFromUrl("https://shopee.com.my/search?keyword=washer")).toBeNull();
  });

  it("never invents an id from unrelated numbers in the path", () => {
    expect(extractShopeeIdentityFromUrl("https://shopee.com.my/random/1782513713/42534045317")).toBeNull();
  });

  it("returns null for a malformed URL", () => {
    expect(extractShopeeIdentityFromUrl("not a url")).toBeNull();
  });
});

describe("extractShopeeIdentityFromUrl — /product/{shopId}/{itemId} path shape", () => {
  // A. The exact production shape.
  it("A: resolves /product/{shopId}/{itemId}", () => {
    expect(extractShopeeIdentityFromUrl("https://shopee.com.my/product/1782513713/42534045317")).toEqual({
      shopId: "1782513713",
      itemId: "42534045317",
    });
  });

  // B. Optional trailing slash.
  it("B: resolves the same path with a trailing slash", () => {
    expect(extractShopeeIdentityFromUrl("https://shopee.com.my/product/1782513713/42534045317/")).toEqual({
      shopId: "1782513713",
      itemId: "42534045317",
    });
  });

  // C. Tracking query params present — resolved using pathname only.
  it("C: resolves using pathname only when tracking query params are present", () => {
    const url = "https://shopee.com.my/product/1782513713/42534045317?exp_group=abc&utm_source=affiliate";

    expect(extractShopeeIdentityFromUrl(url)).toEqual({ shopId: "1782513713", itemId: "42534045317" });
  });

  // D. A different (non-"product") segment must not be treated as this shape.
  it("D: does not resolve a lookalike path whose segment is not exactly 'product'", () => {
    expect(extractShopeeIdentityFromUrl("https://shopee.com.my/random/1782513713/42534045317")).toBeNull();
  });

  // E. Malformed: non-numeric shopId.
  it("E: fails when the shopId segment is not digits-only", () => {
    expect(extractShopeeIdentityFromUrl("https://shopee.com.my/product/foo/42534045317")).toBeNull();
  });

  // F. Malformed: non-numeric itemId.
  it("F: fails when the itemId segment is not digits-only", () => {
    expect(extractShopeeIdentityFromUrl("https://shopee.com.my/product/1782513713/bar")).toBeNull();
  });

  // G. Existing -i pattern still passes.
  it("G: the existing -i.{shopId}.{itemId} pattern still resolves", () => {
    expect(extractShopeeIdentityFromUrl("https://shopee.com.my/Haier-Washer-i.123.456")).toEqual({ shopId: "123", itemId: "456" });
  });

  // H. Existing /opaanlp pattern still passes.
  it("H: the existing /opaanlp/{shopId}/{itemId} pattern still resolves", () => {
    expect(extractShopeeIdentityFromUrl("https://shopee.com.my/opaanlp/1782513713/42534045317")).toEqual({
      shopId: "1782513713",
      itemId: "42534045317",
    });
  });
});
