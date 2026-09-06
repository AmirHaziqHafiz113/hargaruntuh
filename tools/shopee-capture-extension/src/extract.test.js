// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { extractShopeeProductFacts } from "./extract";

function parse(html) {
  return new DOMParser().parseFromString(`<html><body>${html}</body></html>`, "text/html");
}

describe("extractShopeeProductFacts", () => {
  it("A: normal product — H1 title, current RM100, struck-through RM150", () => {
    const doc = parse(`
      <div class="product-info">
        <h1>Haier 20KG Washer</h1>
        <div class="price-block">
          <del class="price-original">RM150</del>
          <div class="price-current">RM100</div>
        </div>
      </div>
    `);

    const result = extractShopeeProductFacts(doc);

    expect(result).toMatchObject({
      ready: true,
      incomplete: false,
      facts: { title: "Haier 20KG Washer", currentPrice: 100, referencePrice: 150, currency: "MYR" },
    });
  });

  it("B: an installment amount (RM8.33/month) must NOT become currentPrice", () => {
    const doc = parse(`
      <h1>Installment Product</h1>
      <div class="price-current">RM100</div>
      <div class="installment-info"><span class="price-current">RM8.33</span>/month</div>
    `);

    const result = extractShopeeProductFacts(doc);

    expect(result).toMatchObject({ ready: true, incomplete: false, facts: { currentPrice: 100 } });
  });

  it("C: a voucher amount must NOT become reference/current price", () => {
    const doc = parse(`
      <h1>Voucher Product</h1>
      <div class="price-current">RM100</div>
      <div class="voucher-banner"><span class="price-current">RM20</span> voucher</div>
    `);

    const result = extractShopeeProductFacts(doc);

    expect(result).toMatchObject({ ready: true, incomplete: false, facts: { currentPrice: 100, referencePrice: null } });
  });

  it("D: cashback/coins amounts must NOT become price evidence", () => {
    const doc = parse(`
      <h1>Cashback Product</h1>
      <div class="price-current">RM100</div>
      <div class="cashback-info"><span class="price-current">RM5</span> cashback</div>
      <div class="coins-info"><span class="price-current">RM3</span> 500 coins</div>
    `);

    const result = extractShopeeProductFacts(doc);

    expect(result).toMatchObject({ ready: true, incomplete: false, facts: { currentPrice: 100, referencePrice: null } });
  });

  it("E: a line-through higher price is accepted as the reference price", () => {
    const doc = parse(`
      <h1>Product E</h1>
      <del>RM150</del>
      <div class="price-current">RM100</div>
    `);

    const result = extractShopeeProductFacts(doc);

    expect(result).toMatchObject({ ready: true, incomplete: false, facts: { currentPrice: 100, referencePrice: 150 } });
  });

  it("F: a line-through price that is not genuinely higher yields referencePrice null", () => {
    const doc = parse(`
      <h1>Product F</h1>
      <del>RM90</del>
      <div class="price-current">RM100</div>
    `);

    const result = extractShopeeProductFacts(doc);

    expect(result).toMatchObject({ ready: true, incomplete: false, facts: { currentPrice: 100, referencePrice: null } });
  });

  it("F: a line-through price equal to the current price also yields referencePrice null", () => {
    const doc = parse(`
      <h1>Product F2</h1>
      <del>RM100</del>
      <div class="price-current">RM100</div>
    `);

    const result = extractShopeeProductFacts(doc);

    expect(result).toMatchObject({ ready: true, incomplete: false, facts: { referencePrice: null } });
  });

  it("G: a recommendation card's price must not override the main product price", () => {
    const doc = parse(`
      <h1>Main Product</h1>
      <div class="price-current">RM100</div>
      <div class="recommend-section">
        <div class="rec-item"><div class="price-current">RM999</div></div>
      </div>
    `);

    const result = extractShopeeProductFacts(doc);

    expect(result).toMatchObject({ ready: true, incomplete: false, facts: { currentPrice: 100 } });
  });

  it("H: an ambiguous multi-variant price range reports incomplete rather than guessing", () => {
    const doc = parse(`
      <h1>Multi Variant Product</h1>
      <div class="variant-a"><div class="price-current">RM80</div></div>
      <div class="variant-b"><div class="price-current">RM120</div></div>
    `);

    const result = extractShopeeProductFacts(doc);

    expect(result).toMatchObject({ ready: true, incomplete: true });
  });

  it("I: a sold-out product is marked unavailable", () => {
    const doc = parse(`
      <h1>Sold Out Product</h1>
      <div class="price-current">RM100</div>
      <div class="stock-status">Sold Out</div>
    `);

    const result = extractShopeeProductFacts(doc);

    expect(result).toMatchObject({ ready: true, incomplete: false, facts: { availability: "out_of_stock" } });
  });

  it("J: no trustworthy reference price yields currentPrice set, referencePrice null", () => {
    const doc = parse(`
      <h1>Plain Product</h1>
      <div class="price-current">RM100</div>
    `);

    const result = extractShopeeProductFacts(doc);

    expect(result).toMatchObject({ ready: true, incomplete: false, facts: { currentPrice: 100, referencePrice: null, availability: "unknown" } });
  });

  it("reports not-ready when the SPA has not rendered a title or price yet", () => {
    const doc = parse(`<div class="spinner">Loading...</div>`);

    expect(extractShopeeProductFacts(doc)).toEqual({ ready: false });
  });

  it("prefers JSON-LD Product/Offer data when present", () => {
    const doc = parse(`
      <script type="application/ld+json">
        ${JSON.stringify({
          "@type": "Product",
          name: "JSON-LD Product",
          offers: { "@type": "Offer", price: "249.90" },
        })}
      </script>
      <h1>JSON-LD Product</h1>
    `);

    const result = extractShopeeProductFacts(doc);

    expect(result).toMatchObject({ ready: true, incomplete: false, facts: { title: "JSON-LD Product", currentPrice: 249.9 } });
  });

  it("rejects a generic Shopee-branded og:title when there is no product-scoped H1", () => {
    const doc = parse(`
      <meta property="og:title" content="Shopee Malaysia | Shop Online" />
      <div class="price-current">RM100</div>
    `);

    expect(extractShopeeProductFacts(doc)).toEqual({ ready: false });
  });

  it("does not treat multiple ambiguous H1 elements as a trustworthy title", () => {
    const doc = parse(`
      <h1>Category Banner</h1>
      <h1>Another Heading</h1>
      <div class="price-current">RM100</div>
    `);

    expect(extractShopeeProductFacts(doc)).toEqual({ ready: false });
  });
});
