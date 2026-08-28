import { describe, expect, it } from "vitest";

import { analyzeShopeeFeedRows } from "./dry-run";
import type { ShopeeFeedColumnMapping } from "./mapping";

const MAPPING: ShopeeFeedColumnMapping = {
  itemId: "item_id",
  shopId: "shop_id",
  modelId: "model_id",
  title: "title",
  shopName: "shop_name",
  currentPrice: "price",
  imageUrl: "image_url",
};

function row(index: number, fields: Record<string, unknown>) {
  return { index, fields };
}

const GOOD_FIELDS = {
  item_id: "1",
  shop_id: "10",
  title: "Wireless Earbuds",
  shop_name: "Aureus Audio",
  price: "99.90",
};

describe("analyzeShopeeFeedRows — valid rows", () => {
  it("accepts a well-formed row", () => {
    const result = analyzeShopeeFeedRows([row(0, GOOD_FIELDS)], MAPPING);

    expect(result.summary.accepted).toBe(1);
    expect(result.summary.rejected).toBe(0);
    expect(result.rows[0].outcome).toBe("accepted");
    expect(result.rows[0].listing?.title).toBe("Wireless Earbuds");
  });
});

describe("analyzeShopeeFeedRows — invalid rows", () => {
  it("rejects a row missing its identity as normalize_failed", () => {
    const result = analyzeShopeeFeedRows([row(0, { ...GOOD_FIELDS, item_id: "" })], MAPPING);

    expect(result.summary.normalizeFailed).toBe(1);
    expect(result.rows[0].reason).toBe("normalize_failed");
  });

  it("rejects a row with a malformed image URL as validation_failed and counts it", () => {
    const result = analyzeShopeeFeedRows([row(0, { ...GOOD_FIELDS, image_url: "not-a-url" })], MAPPING);

    expect(result.summary.validationFailed).toBe(1);
    expect(result.summary.malformedUrlRows).toBe(1);
    expect(result.rows[0].reason).toBe("validation_failed");
  });

  it("rejects a row with an unparseable price and counts it as a malformed price", () => {
    const result = analyzeShopeeFeedRows([row(0, { ...GOOD_FIELDS, price: "call for price" })], MAPPING);

    expect(result.summary.malformedPriceRows).toBe(1);
  });

  it("counts a row with a blank required field as missing-required", () => {
    const result = analyzeShopeeFeedRows([row(0, { ...GOOD_FIELDS, title: "" })], MAPPING);

    expect(result.summary.missingRequiredFieldRows).toBe(1);
  });
});

describe("analyzeShopeeFeedRows — duplicate external identity", () => {
  it("reports rows sharing the same itemId/shopId/variant as a duplicate group", () => {
    const result = analyzeShopeeFeedRows([row(0, GOOD_FIELDS), row(1, GOOD_FIELDS)], MAPPING);

    expect(result.summary.accepted).toBe(2);
    expect(result.summary.duplicateIdentities).toHaveLength(1);
    expect(result.summary.duplicateIdentities[0].rowIndices).toEqual([0, 1]);
  });

  it("does not flag two different products as duplicates", () => {
    const result = analyzeShopeeFeedRows([row(0, GOOD_FIELDS), row(1, { ...GOOD_FIELDS, item_id: "2" })], MAPPING);

    expect(result.summary.duplicateIdentities).toHaveLength(0);
  });
});

describe("analyzeShopeeFeedRows — variants", () => {
  it("reports the same product appearing with multiple distinct variant ids", () => {
    const result = analyzeShopeeFeedRows(
      [row(0, { ...GOOD_FIELDS, model_id: "red" }), row(1, { ...GOOD_FIELDS, model_id: "blue" })],
      MAPPING
    );

    expect(result.summary.variantGroups).toHaveLength(1);
    expect(result.summary.variantGroups[0].variantIds.sort()).toEqual(["blue", "red"]);
  });

  it("does not report a variant group for a single variant id repeated across duplicate rows", () => {
    const result = analyzeShopeeFeedRows(
      [row(0, { ...GOOD_FIELDS, model_id: "red" }), row(1, { ...GOOD_FIELDS, model_id: "red" })],
      MAPPING
    );

    expect(result.summary.variantGroups).toHaveLength(0);
    expect(result.summary.duplicateIdentities).toHaveLength(1);
  });
});

describe("analyzeShopeeFeedRows — mixed good/bad rows", () => {
  it("tallies accepted and rejected independently across a mixed batch", () => {
    const result = analyzeShopeeFeedRows(
      [
        row(0, GOOD_FIELDS),
        row(1, { ...GOOD_FIELDS, item_id: "2", title: "" }),
        row(2, { ...GOOD_FIELDS, item_id: "" }),
      ],
      MAPPING
    );

    expect(result.summary.totalRows).toBe(3);
    expect(result.summary.accepted).toBe(1);
    expect(result.summary.validationFailed).toBe(1);
    expect(result.summary.normalizeFailed).toBe(1);
    expect(result.summary.rejected).toBe(2);
  });
});
