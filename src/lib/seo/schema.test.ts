import { describe, expect, it } from "vitest";

import { buildBreadcrumbSchema, buildProductSchema, serializeJsonLd } from "./schema";

describe("buildProductSchema — valid data", () => {
  it("builds a minimal product with only a name and canonical url", () => {
    const schema = buildProductSchema({ name: "Wireless Earbuds", canonicalUrl: "https://cheapskit.com/products/wireless-earbuds" });

    expect(schema).toEqual({
      "@context": "https://schema.org",
      "@type": "Product",
      name: "Wireless Earbuds",
    });
  });

  it("includes a valid offer with price/currency/url", () => {
    const schema = buildProductSchema({
      name: "Wireless Earbuds",
      canonicalUrl: "https://cheapskit.com/products/wireless-earbuds",
      offer: { price: 129.9, currency: "MYR", url: "https://cheapskit.com/go/abc-123" },
    });

    expect(schema.offers).toEqual({
      "@type": "Offer",
      price: "129.9",
      priceCurrency: "MYR",
      url: "https://cheapskit.com/go/abc-123",
    });
  });

  it("maps a known stockStatus to a schema.org availability URL", () => {
    const schema = buildProductSchema({
      name: "Earbuds",
      canonicalUrl: "https://cheapskit.com/products/earbuds",
      offer: { price: 10, currency: "MYR", url: "https://cheapskit.com/go/x", stockStatus: "in_stock" },
    });

    expect(schema.offers?.availability).toBe("https://schema.org/InStock");
  });

  it("includes brand and a safe image when present", () => {
    const schema = buildProductSchema({
      name: "Earbuds",
      canonicalUrl: "https://cheapskit.com/products/earbuds",
      brand: "Aureus",
      imageUrl: "https://cdn.example.com/earbuds.jpg",
    });

    expect(schema.brand).toEqual({ "@type": "Brand", name: "Aureus" });
    expect(schema.image).toEqual(["https://cdn.example.com/earbuds.jpg"]);
  });

  it("includes aggregateRating only when rating and reviewCount are both valid", () => {
    const schema = buildProductSchema({
      name: "Earbuds",
      canonicalUrl: "https://cheapskit.com/products/earbuds",
      rating: { value: 4.7, reviewCount: 1284 },
    });

    expect(schema.aggregateRating).toEqual({
      "@type": "AggregateRating",
      ratingValue: 4.7,
      reviewCount: 1284,
    });
  });
});

describe("buildProductSchema — never fabricates or emits invalid fields", () => {
  it("omits offers entirely when offer is null", () => {
    expect(buildProductSchema({ name: "x", canonicalUrl: "https://cheapskit.com/products/x", offer: null }).offers).toBeUndefined();
  });

  it("omits offers when price is NaN", () => {
    const schema = buildProductSchema({
      name: "x",
      canonicalUrl: "https://cheapskit.com/products/x",
      offer: { price: Number.NaN, currency: "MYR", url: "https://cheapskit.com/go/x" },
    });

    expect(schema.offers).toBeUndefined();
  });

  it("omits offers when price is negative", () => {
    const schema = buildProductSchema({
      name: "x",
      canonicalUrl: "https://cheapskit.com/products/x",
      offer: { price: -5, currency: "MYR", url: "https://cheapskit.com/go/x" },
    });

    expect(schema.offers).toBeUndefined();
  });

  it("omits availability for an unrecognized stockStatus rather than guessing", () => {
    const schema = buildProductSchema({
      name: "x",
      canonicalUrl: "https://cheapskit.com/products/x",
      offer: { price: 10, currency: "MYR", url: "https://cheapskit.com/go/x", stockStatus: "3 units left maybe" },
    });

    expect(schema.offers?.availability).toBeUndefined();
  });

  it("omits aggregateRating when rating is null", () => {
    expect(buildProductSchema({ name: "x", canonicalUrl: "https://cheapskit.com/products/x", rating: null }).aggregateRating).toBeUndefined();
  });

  it("omits aggregateRating when reviewCount is zero — a rating with no backing reviews is not valid to publish", () => {
    const schema = buildProductSchema({
      name: "x",
      canonicalUrl: "https://cheapskit.com/products/x",
      rating: { value: 4.5, reviewCount: 0 },
    });

    expect(schema.aggregateRating).toBeUndefined();
  });

  it("omits aggregateRating when rating value is out of the 0-5 range", () => {
    const schema = buildProductSchema({
      name: "x",
      canonicalUrl: "https://cheapskit.com/products/x",
      rating: { value: 7.4, reviewCount: 30 },
    });

    expect(schema.aggregateRating).toBeUndefined();
  });

  it("omits aggregateRating when reviewCount is not an integer", () => {
    const schema = buildProductSchema({
      name: "x",
      canonicalUrl: "https://cheapskit.com/products/x",
      rating: { value: 4.5, reviewCount: 3.7 },
    });

    expect(schema.aggregateRating).toBeUndefined();
  });

  it("omits image for an unsafe (javascript:) image URL", () => {
    const schema = buildProductSchema({
      name: "x",
      canonicalUrl: "https://cheapskit.com/products/x",
      imageUrl: "javascript:alert(1)",
    });

    expect(schema.image).toBeUndefined();
  });

  it("omits brand for a blank string", () => {
    const schema = buildProductSchema({ name: "x", canonicalUrl: "https://cheapskit.com/products/x", brand: "   " });

    expect(schema.brand).toBeUndefined();
  });

  it("never includes a null or NaN value anywhere in the emitted object", () => {
    const schema = buildProductSchema({
      name: "x",
      canonicalUrl: "https://cheapskit.com/products/x",
      description: null,
      imageUrl: null,
      brand: null,
      offer: { price: Number.NaN, currency: "MYR", url: "https://cheapskit.com/go/x" },
      rating: { value: Number.NaN, reviewCount: 5 },
    });

    const values = JSON.stringify(schema);

    expect(values).not.toContain("null");
    expect(values).not.toContain("NaN");
  });
});

describe("buildBreadcrumbSchema", () => {
  it("builds Home -> category -> product with sequential positions", () => {
    const schema = buildBreadcrumbSchema([
      { name: "Home", url: "https://cheapskit.com/" },
      { name: "Electronics", url: "https://cheapskit.com/category/electronics" },
      { name: "Wireless Earbuds", url: "https://cheapskit.com/products/wireless-earbuds" },
    ]);

    expect(schema.itemListElement).toEqual([
      { "@type": "ListItem", position: 1, name: "Home", item: "https://cheapskit.com/" },
      { "@type": "ListItem", position: 2, name: "Electronics", item: "https://cheapskit.com/category/electronics" },
      {
        "@type": "ListItem",
        position: 3,
        name: "Wireless Earbuds",
        item: "https://cheapskit.com/products/wireless-earbuds",
      },
    ]);
  });

  it("drops a blank-name item rather than emitting it", () => {
    const schema = buildBreadcrumbSchema([
      { name: "Home", url: "https://cheapskit.com/" },
      { name: "  ", url: "https://cheapskit.com/category/x" },
      { name: "Product", url: "https://cheapskit.com/products/x" },
    ]);

    expect(schema.itemListElement).toHaveLength(2);
    expect(schema.itemListElement.map((item) => item.position)).toEqual([1, 2]);
  });
});

describe("serializeJsonLd", () => {
  it("escapes the '<' in </script> sequences so untrusted text cannot break out of the script tag", () => {
    const serialized = serializeJsonLd({ name: "</script><script>alert(1)</script>" });

    // Escaping "<" alone is sufficient: the HTML parser looks for the raw
    // "</script" byte sequence, and a literal "<" no longer appears anywhere
    // in the serialized output.
    expect(serialized).not.toContain("<");
    expect(serialized).toContain("\\u003c/script>");
  });

  it("produces valid JSON once un-escaped back", () => {
    const value = { a: 1, b: "text" };

    expect(JSON.parse(serializeJsonLd(value).replace(/\\u003c/g, "<"))).toEqual(value);
  });
});
