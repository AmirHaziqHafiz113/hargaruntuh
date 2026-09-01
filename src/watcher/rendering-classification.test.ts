import { describe, expect, it } from "vitest";

import { auditEmbeddedProductData, classifyWatchPageRendering } from "./rendering-classification";

const STATIC_HUB_HTML = `<!doctype html><html><body>
<a href="/product/widget-1">Widget 1</a>
<a href="/product/widget-2">Widget 2</a>
<a href="/product/widget-3">Widget 3</a>
</body></html>`;

const ITEM_LIST_HTML = `<!doctype html><html><head>
<script type="application/ld+json">
{
  "@type": "ItemList",
  "itemListElement": [
    { "@type": "ListItem", "item": { "@type": "Product", "name": "Widget A", "url": "https://www.example.com/product/widget-a" } },
    { "@type": "ListItem", "item": { "@type": "Product", "name": "Widget B", "url": "https://www.example.com/product/widget-b" } }
  ]
}
</script>
</head><body></body></html>`;

const EMBEDDED_STATE_HTML = `<!doctype html><html><head>
<script id="__NEXT_DATA__" type="application/json">
{ "props": { "pageProps": { "products": [
  { "title": "Widget A", "price": 89.0 },
  { "title": "Widget B", "price": 129.0 }
] } } }
</script>
</head><body><div id="__next"></div></body></html>`;

const APP_SHELL_HTML = `<!doctype html><html><head></head><body>
<div id="root"></div>
<script src="/static/js/bundle.js"></script>
</body></html>`;

const ORDINARY_ARTICLE_HTML = `<!doctype html><html><head><title>10 Tips to Save Electricity</title></head><body>
<article><h1>10 Tips to Save Electricity</h1><p>Turn off the lights when you leave a room.</p></article>
</body></html>`;

describe("classifyWatchPageRendering", () => {
  it("classifies a static product hub (links found in server HTML) as STATIC_PRODUCT_HTML", () => {
    const result = classifyWatchPageRendering(STATIC_HUB_HTML, 0, 3);

    expect(result.classification).toBe("STATIC_PRODUCT_HTML");
    expect(result.evidence[0]).toMatch(/3 product-classified link/);
  });

  it("classifies a page with JSON-LD ItemList/Product evidence as STATIC_PRODUCT_HTML", () => {
    const result = classifyWatchPageRendering(ITEM_LIST_HTML, 2, 0);

    expect(result.classification).toBe("STATIC_PRODUCT_HTML");
    expect(result.evidence[0]).toMatch(/2 structured JSON-LD/);
  });

  it("classifies an embedded product-array state (e.g. Next.js __NEXT_DATA__) as EMBEDDED_PRODUCT_STATE", () => {
    const result = classifyWatchPageRendering(EMBEDDED_STATE_HTML, 0, 0);

    expect(result.classification).toBe("EMBEDDED_PRODUCT_STATE");
    expect(result.evidence[0]).toMatch(/application\/json/);
  });

  it("classifies an application shell with no products and no embedded state as LIKELY_CLIENT_RENDERED", () => {
    const result = classifyWatchPageRendering(APP_SHELL_HTML, 0, 0);

    expect(result.classification).toBe("LIKELY_CLIENT_RENDERED");
    expect(result.evidence.some((e) => e.includes("root"))).toBe(true);
  });

  it("classifies an ordinary article with no product/app-shell signals as NO_PRODUCT_COLLECTION", () => {
    const result = classifyWatchPageRendering(ORDINARY_ARTICLE_HTML, 0, 0);

    expect(result.classification).toBe("NO_PRODUCT_COLLECTION");
  });

  it("never guesses LIKELY_CLIENT_RENDERED merely from a hydration marker when real product evidence already exists", () => {
    const html = EMBEDDED_STATE_HTML.replace("</head>", '<script type="application/ld+json">{ "@type": "Product", "name": "X" }</script></head>');
    const result = classifyWatchPageRendering(html, 1, 0);

    expect(result.classification).toBe("STATIC_PRODUCT_HTML");
  });
});

describe("auditEmbeddedProductData", () => {
  it("reports no evidence for a page with no embedded product-shaped JSON", () => {
    const result = auditEmbeddedProductData(APP_SHELL_HTML);

    expect(result.evidenceFound).toBe(false);
    expect(result.genericExtractorApplicable).toBe(false);
  });

  it("reports evidence found, but flags the existing generic extractor as NOT applicable (it only reads a single top-level object)", () => {
    const result = auditEmbeddedProductData(EMBEDDED_STATE_HTML);

    expect(result.evidenceFound).toBe(true);
    expect(result.genericExtractorApplicable).toBe(false);
    expect(result.note).toMatch(/gatherEmbeddedJsonFacts/);
  });
});
