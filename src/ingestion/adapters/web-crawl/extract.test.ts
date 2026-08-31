import { describe, expect, it } from "vitest";

import { extractProductFromHtml, parseMoneyAmount } from "./extract";
import {
  DIFFERENT_CURRENCY_HTML,
  EXTERNAL_CANONICAL_HTML,
  JSON_LD_GRAPH_PRODUCT_HTML,
  JSON_LD_MISSING_PRICE_HTML,
  JSON_LD_NO_SKU_HTML,
  JSON_LD_OFFERS_ARRAY_HTML,
  JSON_LD_PRODUCT_HTML,
  MALFORMED_JSON_LD_THEN_VALID_HTML,
  MICRODATA_ONLY_HTML,
  MULTIPLE_UNRELATED_PRICES_HTML,
  NO_EVIDENCE_HTML,
  OG_ONLY_HTML,
  OLD_PRICE_CLASS_HTML,
  OLD_PRICE_DEL_HTML,
  OUT_OF_STOCK_HTML,
  PURE_MALFORMED_JSON_LD_HTML,
} from "./test-fixtures";

const CONTEXT = { hostname: "www.example.com", externalMerchantId: "merchant-1" };
const PAGE_URL = "https://www.example.com/product/wireless-mouse";

describe("extractProductFromHtml — JSON-LD (title/price/currency/SKU/brand/availability/image/canonical)", () => {
  it("extracts a full JSON-LD Product", () => {
    const result = extractProductFromHtml(JSON_LD_PRODUCT_HTML, PAGE_URL, CONTEXT);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.item.title).toBe("Wireless Mouse");
    expect(result.item.currentPrice).toBe(99);
    expect(result.item.currency).toBe("MYR");
    expect(result.item.sku).toBe("WM-1001");
    expect(result.item.brand).toBe("Acme");
    expect(result.item.availability).toBe("InStock");
    expect(result.item.imageUrl).toBe("https://www.example.com/images/wireless-mouse.jpg");
    expect(result.item.category).toBe("Electronics");
    expect(result.item.extractionMethod).toBe("json-ld");
    expect(result.item.externalProductId).toBe("WM-1001");
  });

  it("accepts an in-scope canonical URL and uses it as productUrl", () => {
    const result = extractProductFromHtml(JSON_LD_PRODUCT_HTML, PAGE_URL, CONTEXT);

    expect(result.ok && result.item.productUrl).toBe("https://www.example.com/product/wireless-mouse");
  });

  it("supports @graph-wrapped Product nodes", () => {
    const result = extractProductFromHtml(JSON_LD_GRAPH_PRODUCT_HTML, "https://www.example.com/product/standing-desk", CONTEXT);

    expect(result.ok).toBe(true);
    expect(result.ok && result.item.title).toBe("Standing Desk");
    expect(result.ok && result.item.currentPrice).toBe(599);
    expect(result.ok && result.item.sku).toBe("SD-2002");
  });

  it("supports an offers array, using the first offer with a parseable price", () => {
    const result = extractProductFromHtml(JSON_LD_OFFERS_ARRAY_HTML, "https://www.example.com/product/running-shoes", CONTEXT);

    expect(result.ok).toBe(true);
    expect(result.ok && result.item.currentPrice).toBe(249);
    expect(result.ok && result.item.availability).toBe("InStock");
  });

  it("tolerates a malformed JSON-LD script block and still uses a later valid one", () => {
    const result = extractProductFromHtml(MALFORMED_JSON_LD_THEN_VALID_HTML, "https://www.example.com/product/backpack", CONTEXT);

    expect(result.ok).toBe(true);
    expect(result.ok && result.item.title).toBe("Backpack");
    expect(result.ok && result.item.currentPrice).toBe(149);
  });

  it("rejects an out-of-scope canonical URL and falls back to the discovered page URL", () => {
    const result = extractProductFromHtml(EXTERNAL_CANONICAL_HTML, "https://www.example.com/product/phone-case", CONTEXT);

    expect(result.ok).toBe(true);
    expect(result.ok && result.item.productUrl).toBe("https://www.example.com/product/phone-case");
  });

  it("reports out-of-stock availability accurately, not as in-stock", () => {
    const result = extractProductFromHtml(OUT_OF_STOCK_HTML, "https://www.example.com/product/coffee-maker", CONTEXT);

    expect(result.ok && result.item.availability).toBe("OutOfStock");
  });

  it("honors an explicit non-MYR currency rather than defaulting to MYR", () => {
    const result = extractProductFromHtml(DIFFERENT_CURRENCY_HTML, "https://www.example.com/product/imported-watch", CONTEXT);

    expect(result.ok && result.item.currency).toBe("USD");
  });
});

describe("extractProductFromHtml — meta tag fallback", () => {
  it("extracts title/price/currency/image from OpenGraph/product meta tags when no JSON-LD Product exists", () => {
    const result = extractProductFromHtml(OG_ONLY_HTML, "https://www.example.com/product/speaker", CONTEXT);

    expect(result.ok).toBe(true);
    expect(result.ok && result.item.title).toBe("Bluetooth Speaker");
    expect(result.ok && result.item.currentPrice).toBe(129);
    expect(result.ok && result.item.currency).toBe("MYR");
    expect(result.ok && result.item.imageUrl).toBe("https://www.example.com/images/speaker.jpg");
    expect(result.ok && result.item.extractionMethod).toBe("meta");
  });
});

describe("extractProductFromHtml — microdata/heuristic fallback", () => {
  it("falls back to Microdata itemprop content when neither JSON-LD nor meta tags are present", () => {
    const result = extractProductFromHtml(MICRODATA_ONLY_HTML, "https://www.example.com/product/widget", CONTEXT);

    expect(result.ok).toBe(true);
    expect(result.ok && result.item.title).toBe("Generic Fallback Widget");
    expect(result.ok && result.item.currentPrice).toBe(45);
    expect(result.ok && result.item.extractionMethod).toBe("heuristic");
  });

  it("fails cleanly (ok: false) when no tier has both title and price evidence", () => {
    const result = extractProductFromHtml(NO_EVIDENCE_HTML, "https://www.example.com/about-us", CONTEXT);

    expect(result.ok).toBe(false);
  });

  it("fails safely, never throwing, when JSON-LD is malformed and no other tier has evidence", () => {
    let result: ReturnType<typeof extractProductFromHtml> | undefined;

    expect(() => {
      result = extractProductFromHtml(PURE_MALFORMED_JSON_LD_HTML, "https://www.example.com/some-page", CONTEXT);
    }).not.toThrow();

    expect(result?.ok).toBe(false);
  });
});

describe("extractProductFromHtml — price safety", () => {
  it("never mistakes a missing price for zero — extraction fails instead", () => {
    const result = extractProductFromHtml(JSON_LD_MISSING_PRICE_HTML, "https://www.example.com/product/notebook", CONTEXT);

    expect(result.ok).toBe(false);
  });

  it("extracts a reference price only from an explicit <del> marker", () => {
    const result = extractProductFromHtml(OLD_PRICE_DEL_HTML, "https://www.example.com/product/blender", CONTEXT);

    expect(result.ok).toBe(true);
    expect(result.ok && result.item.currentPrice).toBe(89);
    expect(result.ok && result.item.referencePrice).toBe(129);
  });

  it("extracts a reference price from an explicit old-price class", () => {
    const result = extractProductFromHtml(OLD_PRICE_CLASS_HTML, "https://www.example.com/product/toaster", CONTEXT);

    expect(result.ok).toBe(true);
    expect(result.ok && result.item.currentPrice).toBe(59);
    expect(result.ok && result.item.referencePrice).toBe(79);
  });

  it("never treats an installment amount, shipping fee, member price, or an unrelated product's price as the reference price", () => {
    const result = extractProductFromHtml(MULTIPLE_UNRELATED_PRICES_HTML, "https://www.example.com/product/sofa", CONTEXT);

    expect(result.ok).toBe(true);
    expect(result.ok && result.item.currentPrice).toBe(1999);
    // No <del>/<s>/was-price/old-price/list-price/rrp marker exists anywhere
    // in this fixture — every other number on the page (166.58 installment,
    // 25.00 shipping, 1899.00 member price, 49.00 unrelated product) must
    // never be picked up as the reference price.
    expect(result.ok && result.item.referencePrice).toBeNull();
  });

  it("leaves referencePrice null when no reference-price evidence exists at all, rather than guessing", () => {
    const result = extractProductFromHtml(JSON_LD_PRODUCT_HTML, PAGE_URL, CONTEXT);

    expect(result.ok && result.item.referencePrice).toBeNull();
  });
});

describe("extractProductFromHtml — identity", () => {
  it("prefers the explicit SKU when present", () => {
    const result = extractProductFromHtml(JSON_LD_PRODUCT_HTML, PAGE_URL, CONTEXT);

    expect(result.ok && result.item.externalProductId).toBe("WM-1001");
  });

  it("falls back to the normalized canonical/page URL when no SKU exists", () => {
    const result = extractProductFromHtml(JSON_LD_NO_SKU_HTML, "https://www.example.com/product/desk-lamp", CONTEXT);

    expect(result.ok).toBe(true);
    expect(result.ok && result.item.sku).toBeNull();
    expect(result.ok && result.item.externalProductId).toBe("https://www.example.com/product/desk-lamp");
  });

  it("maps equivalent URL variants to the same identity when falling back to the URL", () => {
    const bare = extractProductFromHtml(JSON_LD_NO_SKU_HTML, "https://www.example.com/product/desk-lamp", CONTEXT);
    const withFragment = extractProductFromHtml(JSON_LD_NO_SKU_HTML, "https://www.example.com/product/desk-lamp#reviews", CONTEXT);
    const withDefaultPort = extractProductFromHtml(JSON_LD_NO_SKU_HTML, "https://www.example.com:443/product/desk-lamp", CONTEXT);

    expect(bare.ok && withFragment.ok && withDefaultPort.ok).toBe(true);
    expect(bare.ok && bare.item.externalProductId).toBe(withFragment.ok ? withFragment.item.externalProductId : null);
    expect(bare.ok && bare.item.externalProductId).toBe(withDefaultPort.ok ? withDefaultPort.item.externalProductId : null);
  });
});

describe("extractProductFromHtml — confidence", () => {
  it("is high for JSON-LD + a stable SKU", () => {
    const result = extractProductFromHtml(JSON_LD_PRODUCT_HTML, PAGE_URL, CONTEXT);

    expect(result.ok && result.item.extractionConfidence).toBeGreaterThanOrEqual(0.8);
  });

  it("is medium for JSON-LD without a SKU (URL-derived identity)", () => {
    const result = extractProductFromHtml(JSON_LD_NO_SKU_HTML, "https://www.example.com/product/desk-lamp", CONTEXT);

    expect(result.ok && result.item.extractionConfidence).toBeGreaterThanOrEqual(0.5);
    expect(result.ok && result.item.extractionConfidence).toBeLessThan(0.8);
  });

  it("is low for the microdata/heuristic fallback", () => {
    const result = extractProductFromHtml(MICRODATA_ONLY_HTML, "https://www.example.com/product/widget", CONTEXT);

    expect(result.ok && result.item.extractionConfidence).toBeLessThan(0.5);
  });

  it("never reports a confidence of 1 for any tier", () => {
    for (const html of [JSON_LD_PRODUCT_HTML, OG_ONLY_HTML, MICRODATA_ONLY_HTML]) {
      const result = extractProductFromHtml(html, PAGE_URL, CONTEXT);

      expect(result.ok && result.item.extractionConfidence).toBeLessThan(1);
    }
  });
});

describe("parseMoneyAmount", () => {
  it("parses a currency-prefixed string", () => {
    expect(parseMoneyAmount("RM 1,299.00")).toBe(1299);
  });

  it("parses a bare number", () => {
    expect(parseMoneyAmount(99.5)).toBe(99.5);
  });

  it("returns null for a negative number", () => {
    expect(parseMoneyAmount(-5)).toBeNull();
  });

  it("returns null for text with no number in it", () => {
    expect(parseMoneyAmount("Free shipping!")).toBeNull();
  });
});
