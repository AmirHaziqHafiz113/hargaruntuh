import { describe, expect, it } from "vitest";

import {
  mapFeedRowToShopeeCatalogItem,
  validateShopeeFeedMapping,
  type ShopeeFeedColumnMapping,
} from "./mapping";

const HEADERS = ["item_id", "shop_id", "product_title", "shop_name", "price", "was_price", "stars"];

const FULL_MAPPING: ShopeeFeedColumnMapping = {
  itemId: "item_id",
  shopId: "shop_id",
  title: "product_title",
  shopName: "shop_name",
  currentPrice: "price",
  originalPrice: "was_price",
  rating: "stars",
};

describe("validateShopeeFeedMapping — required fields", () => {
  it("accepts a mapping that supplies every required field", () => {
    expect(validateShopeeFeedMapping(FULL_MAPPING, HEADERS)).toEqual({ ok: true });
  });

  it("reports every missing required field", () => {
    const result = validateShopeeFeedMapping({ itemId: "item_id" }, HEADERS);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      const missingFields = result.issues.map((issue) => issue.field);

      expect(missingFields).toEqual(expect.arrayContaining(["shopId", "title", "shopName", "currentPrice"]));
    }
  });
});

describe("validateShopeeFeedMapping — optional fields", () => {
  it("does not require optional fields like rating or category to be mapped", () => {
    const minimal: ShopeeFeedColumnMapping = {
      itemId: "item_id",
      shopId: "shop_id",
      title: "product_title",
      shopName: "shop_name",
      currentPrice: "price",
    };

    expect(validateShopeeFeedMapping(minimal, HEADERS)).toEqual({ ok: true });
  });
});

describe("validateShopeeFeedMapping — unknown columns", () => {
  it("rejects a mapping that points at a column not present in the file", () => {
    const result = validateShopeeFeedMapping({ ...FULL_MAPPING, itemId: "does_not_exist" }, HEADERS);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.some((issue) => issue.field === "itemId" && /not found/i.test(issue.message))).toBe(true);
    }
  });
});

describe("validateShopeeFeedMapping — duplicate logical mapping", () => {
  it("rejects two logical fields mapped to the same column", () => {
    const result = validateShopeeFeedMapping({ ...FULL_MAPPING, originalPrice: "price" }, HEADERS);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.some((issue) => /mapped to both/i.test(issue.message))).toBe(true);
    }
  });
});

describe("mapFeedRowToShopeeCatalogItem — value extraction", () => {
  const row = {
    item_id: "998877",
    shop_id: "112233",
    product_title: "Wireless Earbuds",
    shop_name: "Aureus Audio",
    price: "RM 129.90",
    was_price: "RM 249.00",
    stars: "4.7",
  };

  it("pulls each mapped column into its logical field", () => {
    const item = mapFeedRowToShopeeCatalogItem(row, FULL_MAPPING);

    expect(item).toMatchObject({
      itemId: "998877",
      shopId: "112233",
      title: "Wireless Earbuds",
      shopName: "Aureus Audio",
      currentPrice: "RM 129.90",
      originalPrice: "RM 249.00",
      rating: 4.7,
    });
  });

  it("leaves an unmapped logical field undefined rather than guessing", () => {
    const item = mapFeedRowToShopeeCatalogItem(row, FULL_MAPPING);

    expect(item.category).toBeUndefined();
    expect(item.modelId).toBeUndefined();
  });

  it("produces an empty string for a required field with no mapped column, letting downstream validation catch it", () => {
    const item = mapFeedRowToShopeeCatalogItem(row, { currentPrice: "price" });

    expect(item.itemId).toBe("");
    expect(item.title).toBe("");
  });

  it("passes currentPrice through unconverted — parsing is the existing normalizer's job", () => {
    const item = mapFeedRowToShopeeCatalogItem({ price: "RM 1,299.00" }, { currentPrice: "price" });

    expect(item.currentPrice).toBe("RM 1,299.00");
  });

  it("coerces a numeric field, turning an unparseable value into NaN rather than dropping it", () => {
    const item = mapFeedRowToShopeeCatalogItem({ stars: "not a number" }, { rating: "stars" });

    expect(Number.isNaN(item.rating)).toBe(true);
  });
});
