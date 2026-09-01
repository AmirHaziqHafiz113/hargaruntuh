import { describe, expect, it } from "vitest";

import { extractDealPageProductSignals } from "./product-card-extractor";

const PAGE_URL = "https://www.example.com/hot-deals";
const HOSTNAME = "www.example.com";

const MULTIPLE_JSON_LD_PRODUCTS_HTML = `<!doctype html><html><head>
<script type="application/ld+json">
{ "@type": "Product", "name": "Samsung TV", "url": "https://www.example.com/product/samsung-tv", "offers": { "@type": "Offer", "price": "1999.00", "priceCurrency": "MYR", "availability": "https://schema.org/InStock" } }
</script>
<script type="application/ld+json">
{ "@type": "Product", "name": "LG Fridge", "url": "https://www.example.com/product/lg-fridge", "offers": { "@type": "Offer", "price": "2599.00", "priceCurrency": "MYR", "availability": "https://schema.org/InStock" } }
</script>
</head><body>
<a href="/product/samsung-tv">Samsung TV</a>
<a href="/product/lg-fridge">LG Fridge</a>
</body></html>`;

const ITEM_LIST_HTML = `<!doctype html><html><head>
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "ItemList",
  "itemListElement": [
    { "@type": "ListItem", "position": 1, "item": { "@type": "Product", "name": "Widget A", "url": "https://www.example.com/product/widget-a", "offers": { "price": "89.00", "priceCurrency": "MYR" } } },
    { "@type": "ListItem", "position": 2, "item": { "@type": "Product", "name": "Widget B", "url": "https://www.example.com/product/widget-b", "offers": { "price": "129.00", "priceCurrency": "MYR" } } }
  ]
}
</script>
</head><body></body></html>`;

const LINKS_ONLY_HTML = `<!doctype html><html><body>
<a href="/product/widget-1">Widget 1</a>
<a href="/product/widget-2">Widget 2</a>
</body></html>`;

const TRACKING_PARAMS_HTML = `<!doctype html><html><head>
<script type="application/ld+json">
{ "@type": "Product", "name": "Samsung TV", "url": "https://www.example.com/product/samsung-tv?utm_source=email&fbclid=abc123", "offers": { "price": "1999.00", "priceCurrency": "MYR" } }
</script>
</head><body></body></html>`;

describe("extractDealPageProductSignals — JSON-LD Product cards (task item 4)", () => {
  it("extracts multiple JSON-LD Product cards with price and availability", () => {
    const result = extractDealPageProductSignals(MULTIPLE_JSON_LD_PRODUCTS_HTML, PAGE_URL, HOSTNAME);

    expect(result.structuredProductCount).toBe(2);
    expect(result.signals).toEqual([
      expect.objectContaining({ url: "https://www.example.com/product/lg-fridge", title: "LG Fridge", currentPrice: 2599 }),
      expect.objectContaining({ url: "https://www.example.com/product/samsung-tv", title: "Samsung TV", currentPrice: 1999 }),
    ]);
  });

  it("unwraps an ItemList's itemListElement into individual product signals", () => {
    const result = extractDealPageProductSignals(ITEM_LIST_HTML, PAGE_URL, HOSTNAME);

    expect(result.structuredProductCount).toBe(2);
    expect(result.signals.map((s) => s.url)).toEqual([
      "https://www.example.com/product/widget-a",
      "https://www.example.com/product/widget-b",
    ]);
    expect(result.signals.find((s) => s.url.includes("widget-a"))?.currentPrice).toBe(89);
  });
});

describe("extractDealPageProductSignals — link-only fallback (no structured data)", () => {
  it("still counts bare product links, with no price/discount claimed", () => {
    const result = extractDealPageProductSignals(LINKS_ONLY_HTML, PAGE_URL, HOSTNAME);

    expect(result.structuredProductCount).toBe(0);
    expect(result.productLinkCount).toBe(2);
    expect(result.signals).toHaveLength(2);
    for (const signal of result.signals) {
      expect(signal.currentPrice).toBeNull();
      expect(signal.discountPercent).toBeNull();
    }
  });

  it("populates title from the anchor's own text when no structured price data exists (card-local-facts.ts)", () => {
    const result = extractDealPageProductSignals(LINKS_ONLY_HTML, PAGE_URL, HOSTNAME);

    expect(result.signals.find((s) => s.url.includes("widget-1"))?.title).toBe("Widget 1");
    expect(result.signals.find((s) => s.url.includes("widget-2"))?.title).toBe("Widget 2");
  });
});

describe("extractDealPageProductSignals — tracking query parameters normalized (task item 5/15)", () => {
  it("strips utm_/fbclid-style tracking params from the signal URL", () => {
    const result = extractDealPageProductSignals(TRACKING_PARAMS_HTML, PAGE_URL, HOSTNAME);

    expect(result.signals[0].url).toBe("https://www.example.com/product/samsung-tv");
  });
});

const PRODUCT_GRID_HTML = `<!doctype html><html><body>
<ul class="products">
  <li class="product">
    <a href="/product/example-product-1/"><span class="onsale">-36%</span><img src="/img1.jpg" alt=""></a>
    <h2 class="product-title"><a href="/product/example-product-1/">Example Product One</a></h2>
    <span class="price">RM 99.00</span>
  </li>
  <li class="product">
    <a href="/product/example-product-2/"><span class="onsale">-25%</span></a>
    <h2 class="product-title"><a href="/product/example-product-2/">Example Product Two</a></h2>
    <span class="price"><del>RM 199.00</del> <ins>RM 149.00</ins></span>
  </li>
  <li class="product">
    <a href="/product/example-product-3/"><span class="onsale">-15%</span></a>
    <h2 class="product-title"><a href="/product/example-product-3/">Example Product Three</a></h2>
  </li>
</ul>
</body></html>`;

describe("extractDealPageProductSignals — generic static product grid, no JSON-LD (real false-negative regression)", () => {
  it("finds every card as a product link, enriched with card-local title/discount/price where safely available", () => {
    const result = extractDealPageProductSignals(PRODUCT_GRID_HTML, PAGE_URL, HOSTNAME);

    expect(result.productLinkCount).toBe(3);
    expect(result.structuredProductCount).toBe(0);
    expect(result.signals).toHaveLength(3);

    const one = result.signals.find((s) => s.url.includes("example-product-1"));
    expect(one).toMatchObject({ title: "Example Product One", discountPercent: 36, currentPrice: 99 });

    const two = result.signals.find((s) => s.url.includes("example-product-2"));
    expect(two).toMatchObject({ title: "Example Product Two", discountPercent: 25, currentPrice: 149, referencePrice: 199 });

    const three = result.signals.find((s) => s.url.includes("example-product-3"));
    expect(three).toMatchObject({ title: "Example Product Three", discountPercent: 15, currentPrice: null });
  });

  it("3+ product links with zero JSON-LD gives assessDealWatchTarget enough evidence to qualify the page (task's own core scenario)", async () => {
    const { assessDealWatchTarget } = await import("./assess-watch-target");
    const result = extractDealPageProductSignals(PRODUCT_GRID_HTML, PAGE_URL, HOSTNAME);
    const assessment = assessDealWatchTarget({
      pathname: "/hot-deals",
      productLinkCount: result.productLinkCount,
      structuredProductCount: result.structuredProductCount,
    });

    expect(assessment.watchable).toBe(true);
  });
});

describe("extractDealPageProductSignals — never throws on malformed input", () => {
  it("tolerates malformed JSON-LD", () => {
    const html = `<script type="application/ld+json">{ not valid json </script>`;

    expect(() => extractDealPageProductSignals(html, PAGE_URL, HOSTNAME)).not.toThrow();
  });

  it("tolerates a page with no products at all", () => {
    const result = extractDealPageProductSignals("<html><body>nothing here</body></html>", PAGE_URL, HOSTNAME);

    expect(result.signals).toEqual([]);
    expect(result.productLinkCount).toBe(0);
    expect(result.structuredProductCount).toBe(0);
  });
});
