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

describe("extractDealPageProductSignals — normal Senheng-like hub regression (hub-CPU-runaway follow-up: no behavior change)", () => {
  const ORDINARY_HUB_HTML = `<!doctype html><html><head>
<script type="application/ld+json">
{ "@type": "Product", "name": "Samsung 65\\" TV", "url": "https://www.example.com/product/samsung-tv", "offers": { "@type": "Offer", "price": "3199.00", "priceCurrency": "MYR", "availability": "https://schema.org/InStock" } }
</script>
<script>
  // Ordinary page JS, deliberately not JSON — must never be treated as a JSON-LD block.
  window.dataLayer = window.dataLayer || [];
  function trackEvent(name) { dataLayer.push({ event: name }); }
</script>
</head><body>
<nav>
  <a href="/">Home</a>
  <a href="/about-us/">About Us</a>
  <a href="/customer-service/">Customer Service</a>
  <a href="https://www.facebook.com/example">Facebook</a>
</nav>
<div class="hero-banner"><a href="/x-mas-promo/">X'mas Mega Sale — up to 70% cashback!</a></div>
<ul class="products">
  <li class="product">
    <a href="/product/samsung-tv">
      <span class="onsale">-36%</span>
      <img src="/img1.jpg" alt="">
    </a>
    <h2 class="product-title"><a href="/product/samsung-tv">Samsung 65" TV</a></h2>
  </li>
  <li class="product">
    <a href="/product/lg-fridge/">
      <span class="onsale">-25%</span>
    </a>
    <h2 class="product-title"><a href="/product/lg-fridge/">LG Fridge</a></h2>
    <span class="price"><del>RM 2599.00</del> <ins>RM 1949.00</ins></span>
  </li>
  <!-- Duplicate link to the same product elsewhere on the page (e.g. a "recently viewed" widget) -->
  <li class="product">
    <a href="/product/lg-fridge/">LG Fridge (also featured)</a>
  </li>
</ul>
<footer>
  <a href="/terms/">Terms</a>
  <a href="/privacy/">Privacy</a>
  <a href="/careers/">Careers</a>
</footer>
</body></html>`;

  it("discovers the same products/discounts as before: one JSON-LD product, one card-local product with <del>/<ins> pricing, duplicate links deduped, navigation/footer/social links excluded", () => {
    const result = extractDealPageProductSignals(ORDINARY_HUB_HTML, PAGE_URL, HOSTNAME);

    const byUrl = new Map(result.signals.map((s) => [s.url, s]));

    expect(result.structuredProductCount).toBe(1);
    expect(byUrl.get("https://www.example.com/product/samsung-tv")).toMatchObject({ currentPrice: 3199, availability: "in_stock" });
    expect(byUrl.get("https://www.example.com/product/lg-fridge/")).toMatchObject({ currentPrice: 1949, referencePrice: 2599, discountPercent: 25 });

    // Navigation/footer/social links never counted as products.
    expect(byUrl.has("https://www.example.com/about-us/")).toBe(false);
    expect(byUrl.has("https://www.example.com/terms/")).toBe(false);
    expect(result.signals.some((s) => s.url.includes("facebook.com"))).toBe(false);

    // Exactly two distinct products despite the duplicate LG Fridge link.
    expect(result.signals).toHaveLength(2);
  });
});

describe("extractDealPageProductSignals — hub-CPU-runaway follow-up: large/noisy retailer promotion page stays bounded (production-shape test)", () => {
  it("a page with thousands of unclosed/malformed anchors (the worst case for an unbounded lazy anchor-body scan) still completes quickly, and real product cards appearing BEFORE the noise are still fully found", () => {
    // Worst case for the PREVIOUS unbounded `[\s\S]*?</a>` pattern: many
    // `<a href>` occurrences with NO closing `</a>` anywhere nearby (or at
    // all), forcing a lazy scan to repeatedly search far ahead before
    // failing — see card-local-facts.ts's own ANCHOR_WITH_BODY_PATTERN doc.
    // Real cards are placed FIRST (a realistic page puts its product grid
    // before a large noisy footer/script/tracking section) so this test
    // isolates the CPU/timing question from the SEPARATE, already-accepted,
    // documented "more than MAX_LINKS_SCANNED_PER_WATCH_PAGE significant
    // links before the grid" trade-off (config.ts's own doc) — not what
    // this follow-up is fixing.
    const realProductCards = `
<li class="product"><a href="/product/real-item-1/"><span class="onsale">-40%</span></a><h2><a href="/product/real-item-1/">Real Item One</a></h2></li>
<li class="product"><a href="/product/real-item-2/"><span class="onsale">-20%</span></a><h2><a href="/product/real-item-2/">Real Item Two</a></h2></li>`;

    const noise: string[] = [];

    for (let i = 0; i < 6000; i += 1) {
      // Deliberately UNCLOSED — no </a> anywhere for these.
      noise.push(`<a href="/promo/banner-${i}"><img src="/banner-${i}.jpg" alt="banner">`);
    }

    const html = `<!doctype html><html><body>${realProductCards}${noise.join("\n")}</body></html>`;

    const startedAt = Date.now();
    const result = extractDealPageProductSignals(html, PAGE_URL, HOSTNAME);
    const durationMs = Date.now() - startedAt;

    // Generous bound for CI hardware variance — an O(n^2)/catastrophic scan
    // over ~6000 unclosed anchors would take orders of magnitude longer
    // than this (seconds to minutes, not milliseconds).
    expect(durationMs).toBeLessThan(2000);

    const urls = result.signals.map((s) => s.url);

    expect(urls).toContain("https://www.example.com/product/real-item-1/");
    expect(urls).toContain("https://www.example.com/product/real-item-2/");
  });
});
