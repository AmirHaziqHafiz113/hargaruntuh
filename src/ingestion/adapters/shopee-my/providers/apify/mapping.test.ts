import { describe, expect, it } from "vitest";

import { mapShopeeItemToListing } from "../../normalize";
import { mapApifyRowToShopeeCatalogItem } from "./mapping";

const ROW = {
  item_id: 111222333,
  shop_id: "444555",
  name: "Sample Earbuds",
  price: 49.9,
  original_price: 99.9,
  rating: 4.8,
  rating_count: 120,
  sold_count: 900,
  url: "https://shopee.com.my/sample-earbuds-i.444555.111222333",
  image_url: "https://cf.shopee.com.my/file/abc",
  shop_name: "Sample Store",
  currency: "MYR",
};

describe("mapApifyRowToShopeeCatalogItem", () => {
  it("maps the documented Apify fields to a ShopeeCatalogItem", () => {
    expect(mapApifyRowToShopeeCatalogItem(ROW)).toEqual({
      ok: true,
      item: {
        itemId: "111222333",
        shopId: "444555",
        title: "Sample Earbuds",
        shopName: "Sample Store",
        productUrl: ROW.url,
        imageUrl: ROW.image_url,
        currentPrice: 49.9,
        originalPrice: 99.9,
        rating: 4.8,
        reviewCount: 120,
        soldCount: 900,
      },
    });
  });

  it("falls back to `Shopee Shop <shopId>` when the seller name is missing", () => {
    const result = mapApifyRowToShopeeCatalogItem({ ...ROW, shop_name: undefined });

    expect(result.ok && result.item.shopName).toBe("Shopee Shop 444555");
  });

  it("uses shop.name from fetchDetail rows when shop_name is absent", () => {
    const result = mapApifyRowToShopeeCatalogItem({ ...ROW, shop_name: undefined, shop: { name: "Detail Store" } });

    expect(result.ok && result.item.shopName).toBe("Detail Store");
  });

  it.each([undefined, null, "", "abc", 0, -5, 1.5, "12x"])("rejects invalid item_id %p", (bad) => {
    expect(mapApifyRowToShopeeCatalogItem({ ...ROW, item_id: bad })).toEqual({ ok: false, reason: "invalid_item_id" });
  });

  it.each([undefined, null, "", "abc", 0, -5, 2.5])("rejects invalid shop_id %p", (bad) => {
    expect(mapApifyRowToShopeeCatalogItem({ ...ROW, shop_id: bad })).toEqual({ ok: false, reason: "invalid_shop_id" });
  });

  it.each([undefined, null, "", "free", 0, -1, Number.NaN, Number.POSITIVE_INFINITY])("rejects invalid price %p", (bad) => {
    expect(mapApifyRowToShopeeCatalogItem({ ...ROW, price: bad })).toEqual({ ok: false, reason: "invalid_price" });
  });

  it("rejects a missing title, a non-object row, and a non-MYR currency", () => {
    expect(mapApifyRowToShopeeCatalogItem({ ...ROW, name: "  " })).toEqual({ ok: false, reason: "missing_title" });
    expect(mapApifyRowToShopeeCatalogItem(null)).toEqual({ ok: false, reason: "row_not_object" });
    expect(mapApifyRowToShopeeCatalogItem([ROW])).toEqual({ ok: false, reason: "row_not_object" });
    expect(mapApifyRowToShopeeCatalogItem({ ...ROW, currency: "IDR" })).toEqual({ ok: false, reason: "unsupported_currency" });
  });

  it("drops a garbled original_price instead of passing NaN along", () => {
    const result = mapApifyRowToShopeeCatalogItem({ ...ROW, original_price: "n/a" });

    expect(result.ok && result.item.originalPrice).toBeUndefined();
  });

  it("never populates modelId — not even when the row carries models/variants — so the variant stays `default`", () => {
    const result = mapApifyRowToShopeeCatalogItem({ ...ROW, model_id: 99, models: [{ model_id: 1 }] });

    expect(result.ok).toBe(true);

    if (result.ok) {
      expect("modelId" in result.item).toBe(false);
      expect(mapShopeeItemToListing(result.item).externalVariantId).toBeUndefined();
    }
  });
});
