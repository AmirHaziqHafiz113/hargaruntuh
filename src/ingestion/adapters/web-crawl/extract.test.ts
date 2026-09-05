import { describe, expect, it } from "vitest";

import { extractProductFromHtml, parseMoneyAmount } from "./extract";
import {
  DIFFERENT_CURRENCY_HTML,
  EMBEDDED_JSON_FINAL_OLD_PRICE_HTML,
  EMBEDDED_JSON_REGULAR_PRICE_HTML,
  EXTERNAL_CANONICAL_HTML,
  GENERIC_ARTICLE_WITH_PRICES_HTML,
  GENERIC_CATEGORY_WITH_PRICES_HTML,
  GENERIC_EMBEDDED_JSON_PRODUCT_HTML,
  GENERIC_INSTALLMENT_HEAVY_PRODUCT_HTML,
  GENERIC_JSONLD_WITH_PRICE_HTML,
  GENERIC_META_NO_SKU_HTML,
  GENERIC_MICRODATA_PRODUCT_HTML,
  GENERIC_OPENGRAPH_PRODUCT_HTML,
  GENERIC_OUT_OF_STOCK_NO_PRICE_HTML,
  INSTALLMENT_ONLY_NO_FULL_PRICE_HTML,
  JSON_LD_AGGREGATE_OFFER_HIGH_PRICE_HTML,
  JSON_LD_GRAPH_PRODUCT_HTML,
  JSON_LD_MISSING_PRICE_HTML,
  JSON_LD_NO_SKU_HTML,
  JSON_LD_OFFER_COMPARE_AT_PRICE_HTML,
  JSON_LD_OFFERS_ARRAY_HTML,
  JSON_LD_PRICE_SPECIFICATION_ONLY_HTML,
  JSON_LD_PRICE_SPECIFICATION_OUT_OF_STOCK_HTML,
  JSON_LD_PRODUCT_HTML,
  JSON_LD_RECOMMENDED_PRODUCT_ELSEWHERE_HTML,
  MAGENTO_STYLE_PRICE_WRAPPER_HTML,
  MALFORMED_JSON_LD_THEN_VALID_HTML,
  NO_EVIDENCE_HTML,
  OLD_PRICE_CLASS_HTML,
  OLD_PRICE_DEL_HTML,
  OUT_OF_STOCK_HTML,
  PURE_MALFORMED_JSON_LD_HTML,
  RELATED_PRODUCT_PRICE_BEFORE_PRIMARY_HTML,
} from "./test-fixtures";

const CONTEXT = { hostname: "www.example.com", externalMerchantId: "merchant-1" };
const PAGE_URL = "https://www.example.com/product/wireless-mouse";

describe("extractProductFromHtml — JSON-LD (title/price/currency/SKU/brand/availability/image/canonical)", () => {
  it("extracts a full JSON-LD Product", () => {
    const result = extractProductFromHtml(JSON_LD_PRODUCT_HTML, PAGE_URL, CONTEXT);

    expect(result.item.title).toBe("Wireless Mouse");
    expect(result.price.currentPrice).toBe(99);
    expect(result.price.currency).toBe("MYR");
    expect(result.item.sku).toBe("WM-1001");
    expect(result.item.brand).toBe("Acme");
    expect(result.item.availability).toBe("in_stock");
    expect(result.item.imageUrl).toBe("https://www.example.com/images/wireless-mouse.jpg");
    expect(result.item.category).toBe("Electronics");
    expect(result.item.extractionMethod).toBe("json-ld");
    expect(result.item.externalProductId).toBe("WM-1001");
    expect(result.confirmation.outcome).toBe("confirmed_product");
    expect(result.price.status).toBe("observable");
  });

  it("accepts an in-scope canonical URL and uses it as productUrl", () => {
    const result = extractProductFromHtml(JSON_LD_PRODUCT_HTML, PAGE_URL, CONTEXT);

    expect(result.item.productUrl).toBe("https://www.example.com/product/wireless-mouse");
  });

  it("supports @graph-wrapped Product nodes", () => {
    const result = extractProductFromHtml(JSON_LD_GRAPH_PRODUCT_HTML, "https://www.example.com/product/standing-desk", CONTEXT);

    expect(result.item.title).toBe("Standing Desk");
    expect(result.price.currentPrice).toBe(599);
    expect(result.item.sku).toBe("SD-2002");
  });

  it("supports an offers array, using the first offer with a parseable price", () => {
    const result = extractProductFromHtml(JSON_LD_OFFERS_ARRAY_HTML, "https://www.example.com/product/running-shoes", CONTEXT);

    expect(result.price.currentPrice).toBe(249);
    expect(result.item.availability).toBe("in_stock");
  });

  it("tolerates a malformed JSON-LD script block and still uses a later valid one", () => {
    const result = extractProductFromHtml(MALFORMED_JSON_LD_THEN_VALID_HTML, "https://www.example.com/product/backpack", CONTEXT);

    expect(result.item.title).toBe("Backpack");
    expect(result.price.currentPrice).toBe(149);
  });

  it("rejects an out-of-scope canonical URL and falls back to the discovered page URL", () => {
    const result = extractProductFromHtml(EXTERNAL_CANONICAL_HTML, "https://www.example.com/product/phone-case", CONTEXT);

    expect(result.item.productUrl).toBe("https://www.example.com/product/phone-case");
  });

  it("reports out-of-stock availability accurately, not as in-stock", () => {
    const result = extractProductFromHtml(OUT_OF_STOCK_HTML, "https://www.example.com/product/coffee-maker", CONTEXT);

    expect(result.item.availability).toBe("out_of_stock");
  });

  it("honors an explicit non-MYR currency rather than defaulting to MYR", () => {
    const result = extractProductFromHtml(DIFFERENT_CURRENCY_HTML, "https://www.example.com/product/imported-watch", CONTEXT);

    expect(result.price.currency).toBe("USD");
  });
});

describe("extractProductFromHtml — out-of-stock without a price is a CONFIRMED product, not a failure", () => {
  it("confirms the product and reports price as unavailable, never fabricating a price", () => {
    const result = extractProductFromHtml(GENERIC_OUT_OF_STOCK_NO_PRICE_HTML, "https://www.example.com/product/portable-charger", CONTEXT);

    expect(result.confirmation.outcome).toBe("confirmed_product");
    expect(result.confirmation.confirmedProduct).toBe(true);
    expect(result.item.title).toBe("Portable Charger");
    expect(result.item.sku).toBe("PC-2020");
    expect(result.item.imageUrl).toBe("https://www.example.com/images/portable-charger.jpg");
    expect(result.item.availability).toBe("out_of_stock");
    expect(result.price.status).toBe("unavailable");
    expect(result.price.priceObservable).toBe(false);
    expect(result.price.currentPrice).toBeNull();
  });
});

describe("extractProductFromHtml — OpenGraph/meta strategy", () => {
  it("confirms a product from og:type=product + meta price + availability, even with no SKU", () => {
    const result = extractProductFromHtml(GENERIC_OPENGRAPH_PRODUCT_HTML, "https://www.example.com/random-path/usb-cable", CONTEXT);

    expect(result.item.title).toBe("USB Cable");
    expect(result.item.extractionMethod).toBe("meta");
    expect(result.price.currentPrice).toBe(19.9);
    expect(result.item.availability).toBe("in_stock");
    expect(result.confirmation.outcome).toBe("confirmed_product");
    expect(result.item.sku).toBeNull();
  });

  it("confirms via a strong /product/ URL + og:type=product + availability, with identity falling back to the canonical URL", () => {
    const result = extractProductFromHtml(GENERIC_META_NO_SKU_HTML, "https://www.example.com/product/desk-fan", CONTEXT);

    expect(result.confirmation.outcome).toBe("confirmed_product");
    expect(result.item.sku).toBeNull();
    expect(result.item.externalProductId).toBe("https://www.example.com/product/desk-fan");
  });
});

describe("extractProductFromHtml — schema.org microdata strategy", () => {
  it("recognizes an explicit itemtype=Product as a strong structured signal", () => {
    const result = extractProductFromHtml(GENERIC_MICRODATA_PRODUCT_HTML, "https://www.example.com/product/widget", CONTEXT);

    expect(result.item.title).toBe("Generic Fallback Widget");
    expect(result.price.currentPrice).toBe(45);
    expect(result.item.extractionMethod).toBe("microdata");
    expect(result.confirmation.outcome).toBe("confirmed_product");
    expect(result.confirmation.confirmationConfidence).toBeGreaterThanOrEqual(0.8);
  });
});

describe("extractProductFromHtml — generic embedded product JSON strategy", () => {
  it("recognizes a generically-keyed application/json block as product evidence", () => {
    const result = extractProductFromHtml(GENERIC_EMBEDDED_JSON_PRODUCT_HTML, "https://www.example.com/some-page", CONTEXT);

    expect(result.item.title).toBe("Mechanical Keyboard");
    expect(result.item.sku).toBe("MK-3030");
    expect(result.price.currentPrice).toBe(259);
    expect(result.item.extractionMethod).toBe("embedded-json");
  });
});

describe("extractProductFromHtml — not a product (task item 16 G/H)", () => {
  it("never confirms an article that merely mentions product names/prices in body text", () => {
    const result = extractProductFromHtml(GENERIC_ARTICLE_WITH_PRICES_HTML, "https://www.example.com/blog/top-5-budget-gadgets", CONTEXT);

    expect(result.confirmation.outcome).not.toBe("confirmed_product");
    expect(result.price.status).not.toBe("observable");
  });

  it("never confirms a category/listing page containing many product prices as a single product", () => {
    const result = extractProductFromHtml(GENERIC_CATEGORY_WITH_PRICES_HTML, "https://www.example.com/category/headphones", CONTEXT);

    expect(result.confirmation.outcome).not.toBe("confirmed_product");
  });

  it("fails cleanly (not_product) when no tier has any title/product evidence", () => {
    const result = extractProductFromHtml(NO_EVIDENCE_HTML, "https://www.example.com/about-us", CONTEXT);

    expect(result.confirmation.outcome).toBe("not_product");
  });

  it("never throws, even when JSON-LD is malformed and no other tier has evidence", () => {
    let result: ReturnType<typeof extractProductFromHtml> | undefined;

    expect(() => {
      result = extractProductFromHtml(PURE_MALFORMED_JSON_LD_HTML, "https://www.example.com/some-page", CONTEXT);
    }).not.toThrow();

    expect(result?.confirmation.outcome).toBe("not_product");
  });
});

describe("extractProductFromHtml — price safety", () => {
  it("never mistakes a missing price for zero — the product can still be confirmed via structured evidence", () => {
    const result = extractProductFromHtml(JSON_LD_MISSING_PRICE_HTML, "https://www.example.com/product/notebook", CONTEXT);

    expect(result.confirmation.outcome).toBe("confirmed_product");
    expect(result.price.status).not.toBe("observable");
    expect(result.price.currentPrice).toBeNull();
  });

  it("extracts a reference price only from an explicit <del> marker", () => {
    const result = extractProductFromHtml(OLD_PRICE_DEL_HTML, "https://www.example.com/product/blender", CONTEXT);

    expect(result.price.currentPrice).toBe(89);
    expect(result.price.referencePrice).toBe(129);
  });

  it("extracts a reference price from an explicit old-price class", () => {
    const result = extractProductFromHtml(OLD_PRICE_CLASS_HTML, "https://www.example.com/product/toaster", CONTEXT);

    expect(result.price.currentPrice).toBe(59);
    expect(result.price.referencePrice).toBe(79);
  });

  it("never treats an installment amount, shipping fee, member price, or an unrelated product's price as the current or reference price", () => {
    const result = extractProductFromHtml(GENERIC_INSTALLMENT_HEAVY_PRODUCT_HTML, "https://www.example.com/product/sofa", CONTEXT);

    expect(result.price.currentPrice).toBe(1999);
    expect(result.price.referencePrice).toBeNull();
  });

  it("leaves referencePrice null when no reference-price evidence exists at all, rather than guessing", () => {
    const result = extractProductFromHtml(JSON_LD_PRODUCT_HTML, PAGE_URL, CONTEXT);

    expect(result.price.referencePrice).toBeNull();
  });
});

describe("extractProductFromHtml — structured reference price (Step 0 follow-up Part 4/5)", () => {
  it("extracts a reference price from the SAME JSON-LD Offer's generic compareAtPrice field — no raw-HTML markup needed", () => {
    const result = extractProductFromHtml(JSON_LD_OFFER_COMPARE_AT_PRICE_HTML, "https://www.example.com/product/air-fryer", CONTEXT);

    expect(result.price.currentPrice).toBe(319.9);
    expect(result.price.referencePrice).toBe(499.9);
  });

  it("extracts a reference price from the SAME generic embedded-JSON object's regular_price field", () => {
    const result = extractProductFromHtml(EMBEDDED_JSON_REGULAR_PRICE_HTML, "https://www.example.com/product/blender-pro", CONTEXT);

    expect(result.price.currentPrice).toBe(159);
    expect(result.price.referencePrice).toBe(249);
  });

  it("never treats an AggregateOffer's highPrice/lowPrice range as a reference price — that describes variant pricing, not a before/after discount", () => {
    const result = extractProductFromHtml(JSON_LD_AGGREGATE_OFFER_HIGH_PRICE_HTML, "https://www.example.com/product/phone-case", CONTEXT);

    expect(result.price.currentPrice).toBe(19.9);
    expect(result.price.referencePrice).toBeNull();
  });

  it("never attaches a second, unrelated JSON-LD Product node's price as this product's reference price (Part 11 fixture F)", () => {
    const result = extractProductFromHtml(
      JSON_LD_RECOMMENDED_PRODUCT_ELSEWHERE_HTML,
      "https://www.example.com/product/bluetooth-speaker",
      CONTEXT
    );

    expect(result.item.title).toBe("Bluetooth Speaker");
    expect(result.price.currentPrice).toBe(129);
    // The recommended-product's own compareAtPrice (1299) must never leak
    // in here — only the first (primary) Product node's own evidence is
    // ever used.
    expect(result.price.referencePrice).toBeNull();
  });
});

describe("extractProductFromHtml — generic current-price extraction (production currentPrice=null diagnosis follow-up)", () => {
  it("(fixture A / production shape) extracts current+reference price from priceSpecification when Offer.price is entirely absent — the CONFIRMED real production shape (fetched live from actual production URLs during this investigation)", () => {
    const result = extractProductFromHtml(
      JSON_LD_PRICE_SPECIFICATION_ONLY_HTML,
      "https://www.example.com/product/10kg-washer-dryer/",
      CONTEXT
    );

    expect(result.item.title).toBe("10kg Washer Dryer");
    expect(result.price.currentPrice).toBe(3199);
    expect(result.price.referencePrice).toBe(4999);
    expect(result.price.status).toBe("observable");
    expect(result.priceSignals.jsonLdProductFound).toBe(true);
    expect(result.priceSignals.jsonLdOfferFound).toBe(true);
    expect(result.priceSignals.offerPriceFound).toBe(true);
    // Step 1 Part 4: this is the exact confirmed Senheng production shape —
    // no top-level Offer.price, current+reference both from
    // priceSpecification, distinguished by priceType.
    expect(result.price.currentPriceEvidence).toBe("SCHEMA_ORG_PRICE_SPECIFICATION");
    expect(result.price.referencePriceEvidence).toBe("SCHEMA_ORG_LIST_PRICE");
  });

  it("(fixture B) extracts current+reference price from generic embedded-JSON finalPrice/oldPrice on the SAME object", () => {
    const result = extractProductFromHtml(EMBEDDED_JSON_FINAL_OLD_PRICE_HTML, "https://www.example.com/product/air-fryer-oven", CONTEXT);

    expect(result.price.currentPrice).toBe(3199);
    expect(result.price.referencePrice).toBe(4999);
    expect(result.price.currentPriceEvidence).toBe("EMBEDDED_PRODUCT_JSON");
    expect(result.price.referencePriceEvidence).toBe("EMBEDDED_OLD_PRICE");
  });

  it("(fixture C) extracts current+reference price from generic Magento/platform-style data-price-type/data-price-amount markup, as a last-resort fallback", () => {
    const result = extractProductFromHtml(MAGENTO_STYLE_PRICE_WRAPPER_HTML, "https://www.example.com/product/front-load-washer", CONTEXT);

    expect(result.price.currentPrice).toBe(3199);
    expect(result.price.referencePrice).toBe(4999);
    expect(result.priceSignals.platformPriceFound).toBe(true);
    expect(result.price.currentPriceEvidence).toBe("PLATFORM_FINAL_PRICE");
    expect(result.price.referencePriceEvidence).toBe("PLATFORM_OLD_PRICE");
  });

  it("(fixture D) a related-product's price appearing BEFORE the primary product in document order is never picked up as the current price", () => {
    const result = extractProductFromHtml(
      RELATED_PRODUCT_PRICE_BEFORE_PRIMARY_HTML,
      "https://www.example.com/product/stand-mixer",
      CONTEXT
    );

    expect(result.item.title).toBe("Stand Mixer");
    expect(result.price.currentPrice).toBe(3199);
  });

  it("(fixture F) an installment-only page with no full price anywhere leaves currentPrice null — never becomes the monthly figure", () => {
    const result = extractProductFromHtml(
      INSTALLMENT_ONLY_NO_FULL_PRICE_HTML,
      "https://www.example.com/product/premium-air-conditioner",
      CONTEXT
    );

    expect(result.price.currentPrice).toBeNull();
    expect(result.price.status).not.toBe("observable");
  });

  it("(fixture G groundwork) the production-shaped fixture still extracts a price when out of stock — availability gating is the DEAL FILTER's job, not extraction's (see deal-filter.test.ts)", () => {
    const result = extractProductFromHtml(
      JSON_LD_PRICE_SPECIFICATION_OUT_OF_STOCK_HTML,
      "https://www.example.com/product/faber-stand-fan",
      CONTEXT
    );

    expect(result.item.availability).toBe("out_of_stock");
    expect(result.price.currentPrice).toBe(129);
    expect(result.price.referencePrice).toBe(236);
  });
});

describe("extractProductFromHtml — price-extraction diagnostics (Part 16)", () => {
  it("reports which signals were present when currentPrice ends up null", () => {
    const result = extractProductFromHtml(GENERIC_ARTICLE_WITH_PRICES_HTML, "https://www.example.com/blog/no-product-here", CONTEXT);

    expect(result.priceSignals).toEqual({
      jsonLdProductFound: false,
      jsonLdOfferFound: false,
      offerPriceFound: false,
      metaPriceFound: false,
      platformPriceFound: false,
      htmlPriceBlockFound: false,
    });
  });

  it("reports jsonLdProductFound/jsonLdOfferFound/offerPriceFound true for the production-shaped fixture", () => {
    const result = extractProductFromHtml(
      JSON_LD_PRICE_SPECIFICATION_ONLY_HTML,
      "https://www.example.com/product/10kg-washer-dryer/",
      CONTEXT
    );

    expect(result.priceSignals.jsonLdProductFound).toBe(true);
    expect(result.priceSignals.jsonLdOfferFound).toBe(true);
    expect(result.priceSignals.offerPriceFound).toBe(true);
  });
});

describe("extractProductFromHtml — identity", () => {
  it("prefers the explicit SKU when present", () => {
    const result = extractProductFromHtml(JSON_LD_PRODUCT_HTML, PAGE_URL, CONTEXT);

    expect(result.item.externalProductId).toBe("WM-1001");
  });

  it("falls back to the normalized canonical/page URL when no SKU exists", () => {
    const result = extractProductFromHtml(JSON_LD_NO_SKU_HTML, "https://www.example.com/product/desk-lamp", CONTEXT);

    expect(result.item.sku).toBeNull();
    expect(result.item.externalProductId).toBe("https://www.example.com/product/desk-lamp");
  });

  it("maps equivalent URL variants to the same identity when falling back to the URL", () => {
    const bare = extractProductFromHtml(JSON_LD_NO_SKU_HTML, "https://www.example.com/product/desk-lamp", CONTEXT);
    const withFragment = extractProductFromHtml(JSON_LD_NO_SKU_HTML, "https://www.example.com/product/desk-lamp#reviews", CONTEXT);
    const withDefaultPort = extractProductFromHtml(JSON_LD_NO_SKU_HTML, "https://www.example.com:443/product/desk-lamp", CONTEXT);

    expect(bare.item.externalProductId).toBe(withFragment.item.externalProductId);
    expect(bare.item.externalProductId).toBe(withDefaultPort.item.externalProductId);
  });

  it("confirms a product without requiring a SKU (task item 13)", () => {
    const result = extractProductFromHtml(JSON_LD_NO_SKU_HTML, "https://www.example.com/product/desk-lamp", CONTEXT);

    expect(result.item.sku).toBeNull();
    expect(result.confirmation.outcome).toBe("confirmed_product");
  });
});

describe("extractProductFromHtml — confidence", () => {
  it("is high for a structured Product type with a stable SKU", () => {
    const result = extractProductFromHtml(JSON_LD_PRODUCT_HTML, PAGE_URL, CONTEXT);

    expect(result.confirmation.confirmationConfidence).toBeGreaterThanOrEqual(0.8);
  });

  it("is lower for structured evidence without a SKU (URL-derived identity)", () => {
    const withSku = extractProductFromHtml(JSON_LD_PRODUCT_HTML, PAGE_URL, CONTEXT);
    const withoutSku = extractProductFromHtml(JSON_LD_NO_SKU_HTML, "https://www.example.com/product/desk-lamp", CONTEXT);

    expect(withoutSku.confirmation.confirmationConfidence).toBeLessThan(withSku.confirmation.confirmationConfidence);
  });

  it("never reports a confidence of 1 for any strategy", () => {
    for (const html of [JSON_LD_PRODUCT_HTML, GENERIC_OPENGRAPH_PRODUCT_HTML, GENERIC_MICRODATA_PRODUCT_HTML]) {
      const result = extractProductFromHtml(html, PAGE_URL, CONTEXT);

      expect(result.confirmation.confirmationConfidence).toBeLessThan(1);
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

// Confirms the item-16 fixture list's own "(A)-(F)/(J) can be recognized
// appropriately" summary requirement in one place.
describe("extractProductFromHtml — cross-retailer generic fixture sweep (task item 16)", () => {
  it.each([
    ["JSON-LD + Offer + price", GENERIC_JSONLD_WITH_PRICE_HTML],
    ["JSON-LD + OutOfStock + no price", GENERIC_OUT_OF_STOCK_NO_PRICE_HTML],
    ["OpenGraph product + price meta", GENERIC_OPENGRAPH_PRODUCT_HTML],
    ["schema.org microdata Product", GENERIC_MICRODATA_PRODUCT_HTML],
    ["product URL + meta, no SKU", GENERIC_META_NO_SKU_HTML],
    ["embedded structured JSON", GENERIC_EMBEDDED_JSON_PRODUCT_HTML],
  ])("recognizes a product from: %s", (_label, html) => {
    const result = extractProductFromHtml(html, "https://www.example.com/product/generic-item", CONTEXT);

    expect(result.confirmation.outcome).not.toBe("not_product");
  });

  it.each([
    ["article with prices", GENERIC_ARTICLE_WITH_PRICES_HTML],
    ["category page with many prices", GENERIC_CATEGORY_WITH_PRICES_HTML],
  ])("never confirms a single product from: %s", (_label, html) => {
    const result = extractProductFromHtml(html, "https://www.example.com/blog/some-page", CONTEXT);

    expect(result.confirmation.outcome).not.toBe("confirmed_product");
  });

  it("never mistakes a monthly installment payment for the current price", () => {
    const result = extractProductFromHtml(GENERIC_INSTALLMENT_HEAVY_PRODUCT_HTML, "https://www.example.com/product/sofa", CONTEXT);

    expect(result.price.currentPrice).toBe(1999);
    expect(result.price.currentPrice).not.toBe(166.58);
  });
});

describe("extractProductFromHtml — imageUrl resolution (production-diagnosis follow-up: ingestion_failed root cause)", () => {
  const PRODUCT_URL = "https://www.senheng.com.my/product/10kg-washer-dryer-hd100-a357s8/";

  it("resolves a root-relative og:image against the page URL to a full absolute URL", () => {
    const html = `
      <html><head>
        <meta property="og:title" content="10kg Heat Pump Dryer" />
        <meta property="og:image" content="/wp-content/uploads/2024/dryer.jpg" />
        <meta property="product:price:amount" content="2599" />
      </head><body></body></html>
    `;

    const result = extractProductFromHtml(html, PRODUCT_URL, { hostname: "www.senheng.com.my", externalMerchantId: "senheng" });

    expect(result.item.imageUrl).toBe("https://www.senheng.com.my/wp-content/uploads/2024/dryer.jpg");
  });

  it("resolves a protocol-relative og:image (a different CDN host) to a full absolute URL", () => {
    const html = `
      <html><head>
        <meta property="og:title" content="10kg Heat Pump Dryer" />
        <meta property="og:image" content="//cdn.senheng.com.my/img/dryer.jpg" />
        <meta property="product:price:amount" content="2599" />
      </head><body></body></html>
    `;

    const result = extractProductFromHtml(html, PRODUCT_URL, { hostname: "www.senheng.com.my", externalMerchantId: "senheng" });

    expect(result.item.imageUrl).toBe("https://cdn.senheng.com.my/img/dryer.jpg");
  });

  it("is null (never crashes) when no image is found at all", () => {
    const html = `
      <html><head>
        <meta property="og:title" content="10kg Heat Pump Dryer" />
        <meta property="product:price:amount" content="2599" />
      </head><body></body></html>
    `;

    const result = extractProductFromHtml(html, PRODUCT_URL, { hostname: "www.senheng.com.my", externalMerchantId: "senheng" });

    expect(result.item.imageUrl).toBeNull();
  });

  it("leaves an already-absolute image URL untouched", () => {
    const html = `
      <html><head>
        <meta property="og:title" content="10kg Heat Pump Dryer" />
        <meta property="og:image" content="https://static.senheng.com.my/img/dryer.jpg" />
        <meta property="product:price:amount" content="2599" />
      </head><body></body></html>
    `;

    const result = extractProductFromHtml(html, PRODUCT_URL, { hostname: "www.senheng.com.my", externalMerchantId: "senheng" });

    expect(result.item.imageUrl).toBe("https://static.senheng.com.my/img/dryer.jpg");
  });
});

describe("extractProductFromHtml — product-detail CPU-runaway follow-up: bounded JSON-LD/embedded-JSON script scanning (task item 3/4)", () => {
  const PAGE_URL = "https://www.senheng.com.my/product/haier-20kg-top-load-washer-inverter/";
  const CONTEXT = { hostname: "www.senheng.com.my", externalMerchantId: "senheng" };

  it("a page with many script tags (a sitewide promotional-campaign shape: dozens of small inline scripts alongside the real JSON-LD block) still extracts correctly and completes quickly", () => {
    const campaignScripts = Array.from({ length: 40 }, (_, i) => `<script>window.__campaign${i} = { tier: ${i}, banner: "S-Coin cashback" };</script>`).join("\n");
    const html = `<!doctype html><html><head>
<title>Haier 20kg Top Load Washer Inverter</title>
<script type="application/ld+json">
{ "@type": "Product", "name": "Haier 20kg Top Load Washer Inverter", "sku": "HAIER-WTL20-INV", "offers": { "@type": "Offer", "priceSpecification": [
  { "@type": "UnitPriceSpecification", "price": "2199.00", "priceCurrency": "MYR" },
  { "@type": "UnitPriceSpecification", "price": "2999.00", "priceCurrency": "MYR", "priceType": "https://schema.org/ListPrice" }
], "availability": "https://schema.org/InStock" } }
</script>
${campaignScripts}
</head><body></body></html>`;

    const startedAt = Date.now();
    const result = extractProductFromHtml(html, PAGE_URL, CONTEXT);
    const durationMs = Date.now() - startedAt;

    expect(durationMs).toBeLessThan(1000);
    expect(result.price.currentPrice).toBe(2199);
    expect(result.price.referencePrice).toBe(2999);
    expect(result.price.currentPriceEvidence).toBe("SCHEMA_ORG_PRICE_SPECIFICATION");
    expect(result.price.referencePriceEvidence).toBe("SCHEMA_ORG_LIST_PRICE");
  });

  it("a page with many MALFORMED/unclosed <script type=\"application/ld+json\"> tags (no matching </script> for most of them) completes in bounded time instead of scanning to the end of the document for every one — the same class of fix already applied to the watch-page anchor scan", () => {
    // Deliberately UNCLOSED — no </script> anywhere for these, the worst
    // case for the PREVIOUS unbounded lazy `[\s\S]*?</script>` pattern.
    const unclosedScripts = Array.from(
      { length: 4000 },
      (_, i) => `<script type="application/ld+json">{ "@type": "Product", "name": "Noise ${i}"`
    ).join("");
    const html = `<!doctype html><html><head>
<title>Haier 20kg Top Load Washer Inverter</title>
${unclosedScripts}
<script type="application/ld+json">
{ "@type": "Product", "name": "Haier 20kg Top Load Washer Inverter", "sku": "HAIER-WTL20-INV", "offers": { "@type": "Offer", "price": "2199.00", "priceCurrency": "MYR", "availability": "https://schema.org/InStock" } }
</script>
</head><body></body></html>`;

    const startedAt = Date.now();

    expect(() => extractProductFromHtml(html, PAGE_URL, CONTEXT)).not.toThrow();

    const durationMs = Date.now() - startedAt;

    // Generous CI-safe bound — an O(n^2) unbounded scan over 4000 unclosed
    // script tags would take orders of magnitude longer than this.
    expect(durationMs).toBeLessThan(2000);
  });

  it("a single JSON-LD block far larger than MAX_SCRIPT_BLOCK_CHARS is safely skipped by that one match (never an unbounded scan), while a smaller REAL product block elsewhere on the page is still found", () => {
    const oversizedBlock = `<script type="application/ld+json">{ "@type": "Product", "name": "${"x".repeat(600_000)}" }</script>`;
    const html = `<!doctype html><html><head>
<title>Haier 20kg Top Load Washer Inverter</title>
${oversizedBlock}
<script type="application/ld+json">
{ "@type": "Product", "name": "Haier 20kg Top Load Washer Inverter", "sku": "HAIER-WTL20-INV", "offers": { "@type": "Offer", "price": "2199.00", "priceCurrency": "MYR", "availability": "https://schema.org/InStock" } }
</script>
</head><body></body></html>`;

    const startedAt = Date.now();
    const result = extractProductFromHtml(html, PAGE_URL, CONTEXT);
    const durationMs = Date.now() - startedAt;

    expect(durationMs).toBeLessThan(1000);
    expect(result.price.currentPrice).toBe(2199);
  });
});
