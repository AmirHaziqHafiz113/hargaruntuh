import { describe, expect, it } from "vitest";

import { extractShopeeProductFacts } from "./extract-product-facts";

describe("extractShopeeProductFacts", () => {
  it("extracts title/image/price from JSON-LD Product structured data", () => {
    const html = `
      <html><head>
        <script type="application/ld+json">
          {"@context":"https://schema.org/","@type":"Product","name":"Haier 20KG Washer",
           "image":["https://cf.shopee.com.my/file/abc123"],
           "offers":{"@type":"Offer","price":"2199.00","priceCurrency":"MYR","availability":"https://schema.org/InStock"}}
        </script>
      </head><body></body></html>
    `;

    const facts = extractShopeeProductFacts(html);

    expect(facts.title).toBe("Haier 20KG Washer");
    expect(facts.imageUrl).toBe("https://cf.shopee.com.my/file/abc123");
    expect(facts.currentPrice).toBe(2199);
    expect(facts.currency).toBe("MYR");
    expect(facts.availability).toBe("in_stock");
    // No reference/original price meta present — never guessed from the discount badge.
    expect(facts.referencePrice).toBeNull();
  });

  it("falls back to Open Graph meta tags when there is no JSON-LD", () => {
    const html = `
      <html><head>
        <meta property="og:title" content="Haier 20KG Washer" />
        <meta property="og:image" content="https://cf.shopee.com.my/file/xyz" />
        <meta property="product:price:amount" content="2199.00" />
        <meta property="product:price:currency" content="MYR" />
      </head></html>
    `;

    const facts = extractShopeeProductFacts(html);

    expect(facts.title).toBe("Haier 20KG Washer");
    expect(facts.imageUrl).toBe("https://cf.shopee.com.my/file/xyz");
    expect(facts.currentPrice).toBe(2199);
    expect(facts.currency).toBe("MYR");
  });

  it("returns nulls for a JS-rendered shell page with no usable metadata", () => {
    const html = `<html><head><title>Shopee</title></head><body><div id="root"></div></body></html>`;

    const facts = extractShopeeProductFacts(html);

    expect(facts.title).toBeNull();
    expect(facts.currentPrice).toBeNull();
    expect(facts.referencePrice).toBeNull();
  });

  it("never treats an AggregateOffer's highPrice as a reference/was price", () => {
    const html = `
      <html><head>
        <script type="application/ld+json">
          {"@type":"Product","name":"Variant Product",
           "offers":{"@type":"AggregateOffer","price":"50.00","highPrice":"90.00","priceCurrency":"MYR"}}
        </script>
      </head></html>
    `;

    const facts = extractShopeeProductFacts(html);

    expect(facts.currentPrice).toBe(50);
    expect(facts.referencePrice).toBeNull();
  });

  it("ignores malformed JSON-LD instead of throwing", () => {
    const html = `<script type="application/ld+json">{ not valid json </script>`;

    expect(() => extractShopeeProductFacts(html)).not.toThrow();
    expect(extractShopeeProductFacts(html).title).toBeNull();
  });
});
