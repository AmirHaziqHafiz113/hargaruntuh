import { describe, expect, it } from "vitest";

import { extractCardLocalFacts } from "./card-local-facts";

const PAGE_URL = "https://www.example.com/hot-deals";
const HOSTNAME = "www.example.com";

/**
 * A generic, WooCommerce-STYLE product grid — structurally representative
 * (repeated `<li class="product">` cards, an image-only anchor plus a
 * separate title anchor sharing the same href, a discount badge nested
 * INSIDE the anchor, a <del>/<ins> "was/now" price, an installment note),
 * never a copy of any real retailer's markup and never referencing any
 * retailer name. This is the real STRUCTURE that caused the reported false
 * negative: a bare product anchor with no JSON-LD, whose title/price live
 * in SIBLING markup around it, not inside a single self-contained tag.
 */
const PRODUCT_GRID_HTML = `<!doctype html><html><body>
<div class="site-banner">Storewide savings -70%! Shop now.</div>
<ul class="products">
  <li class="product">
    <a href="/product/example-product-1/">
      <span class="onsale">-36%</span>
      <img src="/img1.jpg" alt="">
    </a>
    <h2 class="product-title"><a href="/product/example-product-1/">Example Product One</a></h2>
    <span class="price">RM 99.00</span>
  </li>
  <li class="product">
    <a href='https://www.example.com/product/example-product-2/'>
      <span class="onsale">-25%</span>
    </a>
    <h2 class="product-title"><a href='https://www.example.com/product/example-product-2/'>Example Product Two</a></h2>
    <span class="price"><del>RM 199.00</del> <ins>RM 149.00</ins></span>
  </li>
  <li class="product">
    <a class="image-link" href="/product/example-product-3/">
      <span class="onsale">-15%</span>
    </a>
    <h2 class="product-title"><a href="/product/example-product-3/">Example Product Three</a></h2>
    <p class="installment-note">or 12 x RM 25.75/mth</p>
  </li>
</ul>
</body></html>`;

function factsFor(url: string, html = PRODUCT_GRID_HTML) {
  return extractCardLocalFacts(html, PAGE_URL, HOSTNAME).get(url);
}

describe("extractCardLocalFacts — href parsing shapes", () => {
  it("finds a relative /product/<slug>/ href", () => {
    expect(factsFor("https://www.example.com/product/example-product-1/")).toBeDefined();
  });

  it("finds an absolute https://.../product/<slug>/ href", () => {
    expect(factsFor("https://www.example.com/product/example-product-2/")).toBeDefined();
  });

  it("finds a single-quoted href (product 2 uses single quotes)", () => {
    expect(factsFor("https://www.example.com/product/example-product-2/")?.discountPercent).toBe(25);
  });

  it("finds a double-quoted href (product 1/3 use double quotes)", () => {
    expect(factsFor("https://www.example.com/product/example-product-1/")?.discountPercent).toBe(36);
  });

  it("finds a product anchor whose OTHER attributes appear before href (attribute order)", () => {
    // product 3's image anchor is `<a class="image-link" href="...">` — class before href.
    expect(factsFor("https://www.example.com/product/example-product-3/")).toBeDefined();
  });

  it("finds the discount badge nested INSIDE the anchor, alongside an <img>", () => {
    expect(factsFor("https://www.example.com/product/example-product-1/")?.discountPercent).toBe(36);
  });

  it("recognizes a product link with no trailing slash", () => {
    const html = `<a href="/product/example-product-4">No Trailing Slash</a>`;

    expect(factsFor("https://www.example.com/product/example-product-4", html)).toBeDefined();
  });

  it("strips tracking query parameters from the map key", () => {
    const html = `<a href="/product/example-product-5/?utm_source=email&fbclid=abc123">Widget 5</a>`;

    expect(factsFor("https://www.example.com/product/example-product-5/", html)).toBeDefined();
  });
});

describe("extractCardLocalFacts — title extraction", () => {
  it("prefers the anchor occurrence with real text over an image-only anchor", () => {
    expect(factsFor("https://www.example.com/product/example-product-1/")?.title).toBe("Example Product One");
    expect(factsFor("https://www.example.com/product/example-product-2/")?.title).toBe("Example Product Two");
  });

  it("decodes numeric HTML character references in a title (e.g. a size/inch mark)", () => {
    const html = `<a href="/product/55-inch-tv/">55&#8243; UHD TV</a>`;

    expect(factsFor("https://www.example.com/product/55-inch-tv/", html)?.title).toBe("55″ UHD TV");
  });
});

describe("extractCardLocalFacts — discount is card-local, never a whole-document scan", () => {
  it("extracts each card's OWN discount percentage", () => {
    expect(factsFor("https://www.example.com/product/example-product-1/")?.discountPercent).toBe(36);
    expect(factsFor("https://www.example.com/product/example-product-2/")?.discountPercent).toBe(25);
    expect(factsFor("https://www.example.com/product/example-product-3/")?.discountPercent).toBe(15);
  });

  it("ignores an unrelated percentage OUTSIDE any product card (a sitewide banner)", () => {
    // The banner's "-70%" sits before the whole grid; product 1's own card
    // discount (-36%) must win, never the banner's.
    expect(factsFor("https://www.example.com/product/example-product-1/")?.discountPercent).toBe(36);
  });
});

describe("extractCardLocalFacts — card-local price, conservative", () => {
  it("extracts a simple, unambiguous card-local current price", () => {
    expect(factsFor("https://www.example.com/product/example-product-1/")?.currentPrice).toBe(99);
  });

  it("extracts <del>/<ins> as reference/current price respectively", () => {
    const facts = factsFor("https://www.example.com/product/example-product-2/");

    expect(facts?.referencePrice).toBe(199);
    expect(facts?.currentPrice).toBe(149);
  });

  it("does NOT treat a nearby installment amount as the product's price", () => {
    const facts = factsFor("https://www.example.com/product/example-product-3/");

    expect(facts?.currentPrice).toBeNull();
    expect(facts?.referencePrice).toBeNull();
  });

  it("still yields title/url/discount even when no trustworthy price is present (task item 4's core rule)", () => {
    const facts = factsFor("https://www.example.com/product/example-product-3/");

    expect(facts?.title).toBe("Example Product Three");
    expect(facts?.discountPercent).toBe(15);
    expect(facts?.currentPrice).toBeNull();
  });
});

describe("extractCardLocalFacts — never throws", () => {
  it("tolerates a page with no product anchors at all", () => {
    expect(() => extractCardLocalFacts("<html><body>nothing here</body></html>", PAGE_URL, HOSTNAME)).not.toThrow();
    expect(extractCardLocalFacts("<html><body>nothing here</body></html>", PAGE_URL, HOSTNAME).size).toBe(0);
  });

  it("tolerates malformed HTML", () => {
    expect(() => extractCardLocalFacts("<a href=", PAGE_URL, HOSTNAME)).not.toThrow();
  });
});

describe("extractCardLocalFacts — hub-CPU-runaway follow-up: bounded anchor scan (task item 1/2/3)", () => {
  it("a huge number of unclosed anchors (no </a> anywhere) completes quickly instead of scanning to the end of the document for every single one", () => {
    const anchors: string[] = [];

    for (let i = 0; i < 8000; i += 1) {
      anchors.push(`<a href="/promo/banner-${i}"><img src="/b${i}.jpg">`);
    }

    const html = `<!doctype html><html><body>${anchors.join("")}</body></html>`;

    const startedAt = Date.now();

    expect(() => extractCardLocalFacts(html, PAGE_URL, HOSTNAME)).not.toThrow();

    const durationMs = Date.now() - startedAt;

    // An O(n^2) unbounded lazy scan over 8000 unclosed anchors would take
    // orders of magnitude longer than this generous CI-safe bound.
    expect(durationMs).toBeLessThan(2000);
  });

  it("a genuine product card whose own anchor body legitimately exceeds MAX_ANCHOR_BODY_CHARS is safely skipped (never falls back to an unbounded scan) rather than crashing or hanging", () => {
    // Deliberately larger than MAX_ANCHOR_BODY_CHARS (4000) — an
    // unrealistic anchor body (e.g. a whole mega-menu mistakenly wrapped in
    // one <a>), which the bounded pattern will not match at all. This is
    // the accepted, documented trade-off (config.ts's own doc) — never a
    // crash, never a hang.
    const oversizedAnchorBody = "x".repeat(5000);
    const html = `<!doctype html><html><body><a href="/product/huge-card/">${oversizedAnchorBody}</a></body></html>`;

    expect(() => extractCardLocalFacts(html, PAGE_URL, HOSTNAME)).not.toThrow();

    const result = extractCardLocalFacts(html, PAGE_URL, HOSTNAME);

    expect(result.has("https://www.example.com/product/huge-card/")).toBe(false);
  });

  it("still finds real product cards that appear within the first MAX_ANCHOR_SCANS_PER_WATCH_PAGE anchors, even alongside a large number of unrelated ones", () => {
    const anchors = ['<a href="/product/real-card/"><span class="onsale">-30%</span></a>'];

    for (let i = 0; i < 500; i += 1) {
      anchors.push(`<a href="/nav/item-${i}/">Nav ${i}</a>`);
    }

    const html = `<!doctype html><html><body>${anchors.join("")}</body></html>`;
    const facts = extractCardLocalFacts(html, PAGE_URL, HOSTNAME).get("https://www.example.com/product/real-card/");

    expect(facts?.discountPercent).toBe(30);
  });
});
