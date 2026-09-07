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

  it("a normal price with no nearby qualifier text defaults to priceQualifier NORMAL", () => {
    const doc = parse(`<h1>Normal Product</h1><div class="price-current">RM100</div>`);

    const result = extractShopeeProductFacts(doc);

    expect(result).toMatchObject({ facts: { currentPrice: 100, priceQualifier: "NORMAL" } });
  });

  it("AFTER-VOUCHER SAFETY: a price with a bare-text-sibling 'After Voucher' label is captured with priceQualifier AFTER_VOUCHER, never dropped as an excluded voucher amount", () => {
    const doc = parse(`
      <h1>Razer BlackShark V2 X</h1>
      <div class="price-block"><span class="price-current">RM88.91</span> After Voucher</div>
    `);

    const result = extractShopeeProductFacts(doc);

    expect(result).toMatchObject({
      ready: true,
      incomplete: false,
      facts: { currentPrice: 88.91, priceQualifier: "AFTER_VOUCHER" },
    });
  });

  it("AFTER-VOUCHER SAFETY: an 'After Voucher' label wrapped in its OWN sibling element is also recognised", () => {
    const doc = parse(`
      <h1>Razer BlackShark V2 X</h1>
      <div class="price-row">
        <div class="price-current">RM88.91</div>
        <div class="price-qualifier">After Voucher</div>
      </div>
    `);

    const result = extractShopeeProductFacts(doc);

    expect(result).toMatchObject({
      ready: true,
      incomplete: false,
      facts: { currentPrice: 88.91, priceQualifier: "AFTER_VOUCHER" },
    });
  });

  it("AFTER-VOUCHER SAFETY: an UNRELATED voucher-claim banner elsewhere is still excluded even when a legitimate After-Voucher price is also present", () => {
    const doc = parse(`
      <h1>Razer BlackShark V2 X</h1>
      <div class="price-row">
        <div class="price-current">RM88.91</div>
        <div class="price-qualifier">After Voucher</div>
      </div>
      <div class="voucher-banner"><span class="price-current">RM20</span> voucher</div>
    `);

    const result = extractShopeeProductFacts(doc);

    expect(result).toMatchObject({
      ready: true,
      incomplete: false,
      facts: { currentPrice: 88.91, priceQualifier: "AFTER_VOUCHER" },
    });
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

describe("extractShopeeProductFacts — product-scoped availability", () => {
  it("A: visible IN STOCK + enabled Add to Cart + a HIDDEN unrelated 'OUT OF STOCK' node still resolves in_stock", () => {
    const doc = parse(`
      <h1>Main Product</h1>
      <div class="price-current">RM109.99</div>
      <div class="stock-label">IN STOCK</div>
      <button>Add to Cart</button>
      <div class="unrelated-hidden" hidden>OUT OF STOCK</div>
    `);

    expect(extractShopeeProductFacts(doc)).toMatchObject({ facts: { availability: "in_stock" } });
  });

  it("B: visible IN STOCK + enabled Buy Now, with a sold-out RECOMMENDATION card elsewhere, still resolves in_stock", () => {
    const doc = parse(`
      <h1>Main Product</h1>
      <div class="price-current">RM109.99</div>
      <div class="stock-label">IN STOCK</div>
      <button>Buy Now</button>
      <div class="recommend-section">
        <div class="rec-item"><div>Sold Out</div></div>
      </div>
    `);

    expect(extractShopeeProductFacts(doc)).toMatchObject({ facts: { availability: "in_stock" } });
  });

  it("C: one disabled color/variant swatch never marks an otherwise-purchasable product out_of_stock", () => {
    const doc = parse(`
      <h1>Main Product</h1>
      <div class="price-current">RM109.99</div>
      <button disabled class="variant-swatch">Red</button>
      <button>Add to Cart</button>
    `);

    const result = extractShopeeProductFacts(doc);

    expect(result.facts.availability).not.toBe("out_of_stock");
    expect(result.facts.availability).toBe("in_stock");
  });

  it("D: a visible product-scoped Sold Out label with the purchase button disabled resolves out_of_stock", () => {
    const doc = parse(`
      <h1>Main Product</h1>
      <div class="price-current">RM109.99</div>
      <div class="stock-label">Sold Out</div>
      <button disabled>Add to Cart</button>
    `);

    expect(extractShopeeProductFacts(doc)).toMatchObject({ facts: { availability: "out_of_stock" } });
  });

  it("D2: a purchase CTA whose own text has become 'Sold Out' also resolves out_of_stock", () => {
    const doc = parse(`
      <h1>Main Product</h1>
      <div class="price-current">RM109.99</div>
      <button>Sold Out</button>
    `);

    expect(extractShopeeProductFacts(doc)).toMatchObject({ facts: { availability: "out_of_stock" } });
  });

  it("E: a HIDDEN product-scoped Sold Out label alongside a visible IN STOCK label resolves in_stock", () => {
    const doc = parse(`
      <h1>Main Product</h1>
      <div class="price-current">RM109.99</div>
      <div class="stock-label">IN STOCK</div>
      <div hidden>Sold Out</div>
    `);

    expect(extractShopeeProductFacts(doc)).toMatchObject({ facts: { availability: "in_stock" } });
  });

  it("F: conflicting VISIBLE evidence with no purchase control to scope it resolves unknown, never a guess", () => {
    const doc = parse(`
      <h1>Main Product</h1>
      <div class="price-current">RM109.99</div>
      <div class="label-a">IN STOCK</div>
      <div class="label-b">Sold Out</div>
    `);

    expect(extractShopeeProductFacts(doc)).toMatchObject({ facts: { availability: "unknown" } });
  });

  it("G: the existing genuine product-level sold-out fixture (no purchase control at all) still resolves out_of_stock", () => {
    const doc = parse(`
      <h1>Sold Out Product</h1>
      <div class="price-current">RM100</div>
      <div class="stock-status">Sold Out</div>
    `);

    expect(extractShopeeProductFacts(doc)).toMatchObject({ facts: { availability: "out_of_stock" } });
  });

  it("never reads availability out of raw <script>/<style> text content", () => {
    const doc = parse(`
      <h1>Main Product</h1>
      <div class="price-current">RM109.99</div>
      <div class="stock-label">IN STOCK</div>
      <button>Add to Cart</button>
      <script>window.__STATE__ = { otherVariant: "out_of_stock" };</script>
      <style>.sold-out-badge::after { content: "Out of Stock"; }</style>
    `);

    expect(extractShopeeProductFacts(doc)).toMatchObject({ facts: { availability: "in_stock" } });
  });

  it("does not treat aria-hidden or display:none as visible evidence", () => {
    const doc = parse(`
      <h1>Main Product</h1>
      <div class="price-current">RM109.99</div>
      <div class="stock-label">IN STOCK</div>
      <div aria-hidden="true">Sold Out</div>
      <div style="display: none">Out of Stock</div>
    `);

    expect(extractShopeeProductFacts(doc)).toMatchObject({ facts: { availability: "in_stock" } });
  });
});
