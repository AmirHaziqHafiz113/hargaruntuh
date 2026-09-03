/**
 * Synthetic local HTML fixtures for extract.ts/collector.ts tests (task
 * item 18) — never a real retailer page, never fetched over the network.
 * Not itself a `.test.ts` file, so vitest never runs it directly; it is
 * only ever imported by test files.
 */

export const JSON_LD_PRODUCT_HTML = `<!doctype html><html><head>
<title>Wireless Mouse — Example Store</title>
<link rel="canonical" href="https://www.example.com/product/wireless-mouse" />
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Product",
  "name": "Wireless Mouse",
  "sku": "WM-1001",
  "brand": { "@type": "Brand", "name": "Acme" },
  "image": "https://www.example.com/images/wireless-mouse.jpg",
  "category": "Electronics",
  "offers": {
    "@type": "Offer",
    "price": "99.00",
    "priceCurrency": "MYR",
    "availability": "https://schema.org/InStock",
    "url": "https://www.example.com/product/wireless-mouse"
  }
}
</script>
</head><body><h1>Wireless Mouse</h1></body></html>`;

export const JSON_LD_GRAPH_PRODUCT_HTML = `<!doctype html><html><head>
<title>Standing Desk</title>
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebPage", "name": "Standing Desk page" },
    {
      "@type": "Product",
      "name": "Standing Desk",
      "sku": "SD-2002",
      "offers": { "@type": "Offer", "price": 599, "priceCurrency": "MYR", "availability": "InStock" }
    }
  ]
}
</script>
</head><body></body></html>`;

export const JSON_LD_OFFERS_ARRAY_HTML = `<!doctype html><html><head>
<title>Running Shoes</title>
<script type="application/ld+json">
{
  "@type": "Product",
  "name": "Running Shoes",
  "sku": "RS-3003",
  "offers": [
    { "@type": "Offer", "price": "249.00", "priceCurrency": "MYR", "availability": "InStock" },
    { "@type": "Offer", "price": "259.00", "priceCurrency": "MYR", "availability": "OutOfStock" }
  ]
}
</script>
</head><body></body></html>`;

export const PURE_MALFORMED_JSON_LD_HTML = `<!doctype html><html><head>
<title>Some Page</title>
<script type="application/ld+json">
{ this is not valid json ][ at all
</script>
</head><body><p>No usable JSON-LD, no meta tags, no microdata.</p></body></html>`;

export const MALFORMED_JSON_LD_THEN_VALID_HTML = `<!doctype html><html><head>
<title>Backpack</title>
<script type="application/ld+json">
{ this is not valid json at all ][
</script>
<script type="application/ld+json">
{
  "@type": "Product",
  "name": "Backpack",
  "sku": "BP-4004",
  "offers": { "@type": "Offer", "price": "149.00", "priceCurrency": "MYR" }
}
</script>
</head><body></body></html>`;

export const JSON_LD_MISSING_PRICE_HTML = `<!doctype html><html><head>
<title>Notebook</title>
<script type="application/ld+json">
{ "@type": "Product", "name": "Notebook", "sku": "NB-5005" }
</script>
</head><body></body></html>`;

export const JSON_LD_NO_SKU_HTML = `<!doctype html><html><head>
<title>Desk Lamp</title>
<script type="application/ld+json">
{
  "@type": "Product",
  "name": "Desk Lamp",
  "offers": { "@type": "Offer", "price": "79.00", "priceCurrency": "MYR" }
}
</script>
</head><body></body></html>`;

export const EXTERNAL_CANONICAL_HTML = `<!doctype html><html><head>
<title>Phone Case</title>
<link rel="canonical" href="https://evil-domain.example/steal-traffic" />
<script type="application/ld+json">
{ "@type": "Product", "name": "Phone Case", "sku": "PC-6006", "offers": { "@type": "Offer", "price": "39.00", "priceCurrency": "MYR" } }
</script>
</head><body></body></html>`;

export const OG_ONLY_HTML = `<!doctype html><html><head>
<title>Bluetooth Speaker</title>
<meta property="og:title" content="Bluetooth Speaker" />
<meta property="og:image" content="https://www.example.com/images/speaker.jpg" />
<meta property="product:price:amount" content="129.00" />
<meta property="product:price:currency" content="MYR" />
</head><body></body></html>`;

export const OLD_PRICE_DEL_HTML = `<!doctype html><html><head>
<title>Blender</title>
<script type="application/ld+json">
{ "@type": "Product", "name": "Blender", "sku": "BL-7007", "offers": { "@type": "Offer", "price": "89.00", "priceCurrency": "MYR" } }
</script>
</head><body>
<p>Now: RM89.00 <del>RM 129.00</del></p>
</body></html>`;

export const OLD_PRICE_CLASS_HTML = `<!doctype html><html><head>
<title>Toaster</title>
<script type="application/ld+json">
{ "@type": "Product", "name": "Toaster", "sku": "TS-8008", "offers": { "@type": "Offer", "price": "59.00", "priceCurrency": "MYR" } }
</script>
</head><body>
<span class="price current-price">RM 59.00</span>
<span class="old-price">RM 79.00</span>
</body></html>`;

export const MULTIPLE_UNRELATED_PRICES_HTML = `<!doctype html><html><head>
<title>Sofa</title>
<script type="application/ld+json">
{ "@type": "Product", "name": "Sofa", "sku": "SF-9009", "offers": { "@type": "Offer", "price": "1999.00", "priceCurrency": "MYR" } }
</script>
</head><body>
<div class="installment">As low as RM 166.58/month for 12 months</div>
<div class="shipping">Shipping: RM 25.00</div>
<div class="member-price">Member price RM 1899.00</div>
<div class="savings">Save 20%!</div>
<div class="related-product"><span class="price">RM 49.00</span> Related item</div>
</body></html>`;

export const OUT_OF_STOCK_HTML = `<!doctype html><html><head>
<title>Coffee Maker</title>
<script type="application/ld+json">
{ "@type": "Product", "name": "Coffee Maker", "sku": "CM-1010", "offers": { "@type": "Offer", "price": "199.00", "priceCurrency": "MYR", "availability": "https://schema.org/OutOfStock" } }
</script>
</head><body></body></html>`;

export const DIFFERENT_CURRENCY_HTML = `<!doctype html><html><head>
<title>Imported Watch</title>
<script type="application/ld+json">
{ "@type": "Product", "name": "Imported Watch", "sku": "IW-1111", "offers": { "@type": "Offer", "price": "299.00", "priceCurrency": "USD" } }
</script>
</head><body></body></html>`;

/** JSON-LD Product whose Offer carries a generic `compareAtPrice` field alongside `price` — the structured-evidence reference-price path (Step 0 follow-up Part 4/5), never the raw-HTML <del>/<s> fallback. */
export const JSON_LD_OFFER_COMPARE_AT_PRICE_HTML = `<!doctype html><html><head>
<title>Air Fryer</title>
<script type="application/ld+json">
{ "@type": "Product", "name": "Air Fryer", "sku": "AF-4004", "offers": { "@type": "Offer", "price": "319.90", "compareAtPrice": "499.90", "priceCurrency": "MYR" } }
</script>
</head><body></body></html>`;

/** Generic embedded JSON product object carrying both `price` and `regular_price` — the SAME object, never a page-wide scan. */
export const EMBEDDED_JSON_REGULAR_PRICE_HTML = `<!doctype html><html><head><title>Blender Pro</title></head><body>
<script type="application/json" id="product-data">
{ "title": "Blender Pro", "sku": "BP-5005", "price": "159.00", "regular_price": "249.00", "currency": "MYR" }
</script>
</body></html>`;

/**
 * A schema.org AggregateOffer highPrice/lowPrice pair (a price RANGE across
 * variants, never a before/after discount) sitting alongside the actual
 * Product's own single-price Offer — highPrice must NEVER be treated as a
 * reference/original price (Step 0 follow-up Part 5: ambiguous evidence
 * stays null, never invented).
 */
export const JSON_LD_AGGREGATE_OFFER_HIGH_PRICE_HTML = `<!doctype html><html><head>
<title>Phone Case</title>
<script type="application/ld+json">
{
  "@type": "Product",
  "name": "Phone Case",
  "sku": "PCS-6006",
  "offers": { "@type": "AggregateOffer", "lowPrice": "19.90", "highPrice": "49.90", "price": "19.90", "priceCurrency": "MYR" }
}
</script>
</head><body></body></html>`;

/**
 * TWO separate JSON-LD Product nodes on the same page — the primary
 * product first, then a "you may also like" recommended product with its
 * OWN, unrelated, higher price. Only the FIRST node's own evidence must
 * ever be used for the primary product's referencePrice — a second
 * product's price must never leak in as this product's "was" price (Step 0
 * follow-up Part 11 fixture F).
 */
export const JSON_LD_RECOMMENDED_PRODUCT_ELSEWHERE_HTML = `<!doctype html><html><head>
<title>Bluetooth Speaker</title>
<script type="application/ld+json">
[
  { "@type": "Product", "name": "Bluetooth Speaker", "sku": "BS-7007", "offers": { "@type": "Offer", "price": "129.00", "priceCurrency": "MYR" } },
  { "@type": "Product", "name": "Premium Soundbar", "sku": "SB-8008", "offers": { "@type": "Offer", "price": "899.00", "compareAtPrice": "1299.00", "priceCurrency": "MYR" } }
]
</script>
</head><body></body></html>`;

export const MICRODATA_ONLY_HTML = `<!doctype html><html><head><title>Fallback Page</title></head><body>
<div itemscope itemtype="https://schema.org/Product">
  <span itemprop="name">Generic Fallback Widget</span>
  <span itemprop="price" content="45.00">RM45.00</span>
  <span itemprop="priceCurrency" content="MYR"></span>
</div>
</body></html>`;

export const NO_EVIDENCE_HTML = `<!doctype html><html><head><title>About Us</title></head><body>
<p>We are a great company with many prices somewhere maybe, RM.</p>
</body></html>`;

/** No `<title>`, no `<h1>`, no structured data at all — the one case where even the last-resort heuristic strategy finds nothing, regardless of what URL the page happens to be served at. */
export const TRULY_NO_TITLE_HTML = `<!doctype html><html><head></head><body>
<p>Some content with no title tag and RM 50 mentioned in passing.</p>
</body></html>`;

// -----------------------------------------------------------------------------
// Cross-retailer generic fixtures (task item 16). Deliberately named after
// the ECOMMERCE PATTERN they represent, never a real retailer — these
// stand in for "some site using JSON-LD", "some site using OpenGraph",
// etc., not any specific brand.
// -----------------------------------------------------------------------------

/** (A) JSON-LD Product + Offer + price — same shape as JSON_LD_PRODUCT_HTML above, kept as its own named alias for the item-16 fixture list. */
export const GENERIC_JSONLD_WITH_PRICE_HTML = JSON_LD_PRODUCT_HTML;

/** (B/J) JSON-LD Product, OutOfStock, with SKU + image, but the Offer carries NO price field at all — the exact "confirmed product, no observable price" case this hardening exists for. */
export const GENERIC_OUT_OF_STOCK_NO_PRICE_HTML = `<!doctype html><html><head>
<title>Portable Charger</title>
<link rel="canonical" href="https://www.example.com/product/portable-charger" />
<script type="application/ld+json">
{
  "@type": "Product",
  "name": "Portable Charger",
  "sku": "PC-2020",
  "image": "https://www.example.com/images/portable-charger.jpg",
  "offers": { "@type": "Offer", "priceCurrency": "MYR", "availability": "https://schema.org/OutOfStock" }
}
</script>
</head><body></body></html>`;

/** (C) OpenGraph product page with an explicit og:type=product AND product price meta — a stronger corroborated-signal case than a bare og:title. */
export const GENERIC_OPENGRAPH_PRODUCT_HTML = `<!doctype html><html><head>
<title>USB Cable</title>
<meta property="og:type" content="product" />
<meta property="og:title" content="USB Cable" />
<meta property="og:image" content="https://www.example.com/images/usb-cable.jpg" />
<meta property="product:price:amount" content="19.90" />
<meta property="product:price:currency" content="MYR" />
<meta property="product:availability" content="in stock" />
</head><body></body></html>`;

/** (D) schema.org microdata Product — same shape as MICRODATA_ONLY_HTML above, kept as its own named alias for the item-16 fixture list. */
export const GENERIC_MICRODATA_PRODUCT_HTML = MICRODATA_ONLY_HTML;

/** (E) A strong /product/ URL with product meta (og:type=product + availability) but NO SKU anywhere and no JSON-LD/microdata — must still confirm via the corroborated-weak-signal path, with identity falling back to the canonical URL. */
export const GENERIC_META_NO_SKU_HTML = `<!doctype html><html><head>
<title>Desk Fan</title>
<meta property="og:type" content="product" />
<meta property="og:title" content="Desk Fan" />
<meta property="product:price:amount" content="45.00" />
<meta property="product:price:currency" content="MYR" />
<meta property="product:availability" content="InStock" />
</head><body></body></html>`;

/** (F) A generic embedded product JSON block — `<script type="application/json">` with recognizable, generically-named keys, not tied to any specific platform. */
export const GENERIC_EMBEDDED_JSON_PRODUCT_HTML = `<!doctype html><html><head><title>Embedded Product</title></head><body>
<script type="application/json" id="product-data">
{ "title": "Mechanical Keyboard", "sku": "MK-3030", "price": "259.00", "currency": "MYR", "availability": "InStock", "image": "https://www.example.com/images/keyboard.jpg" }
</script>
</body></html>`;

/** (G) An article that mentions real product names and prices in body text only — must never be confirmed as a single product. */
export const GENERIC_ARTICLE_WITH_PRICES_HTML = `<!doctype html><html><head><title>Top 5 Budget Gadgets This Year</title></head><body>
<h1>Top 5 Budget Gadgets This Year</h1>
<p>The wireless earbuds are a steal at RM 89.00, while the smartwatch runs RM 199.00. Both are worth it.</p>
</body></html>`;

/** (H) A category/listing page mentioning many product prices — must never be confirmed as a single product. */
export const GENERIC_CATEGORY_WITH_PRICES_HTML = `<!doctype html><html><head><title>Shop All Headphones</title></head><body>
<h1>All Headphones</h1>
<div class="product-card"><span class="price">RM 59.00</span> Headphone A</div>
<div class="product-card"><span class="price">RM 129.00</span> Headphone B</div>
<div class="product-card"><span class="price">RM 249.00</span> Headphone C</div>
</body></html>`;

/** (I) An installment-heavy product page — same shape as MULTIPLE_UNRELATED_PRICES_HTML above, kept as its own named alias for the item-16 fixture list. */
export const GENERIC_INSTALLMENT_HEAVY_PRODUCT_HTML = MULTIPLE_UNRELATED_PRICES_HTML;

// -----------------------------------------------------------------------------
// Production current-price extraction fixtures (currentPrice=null diagnosis
// follow-up). PRODUCTION_SHAPED_PRICE_SPECIFICATION_HTML mirrors the ACTUAL
// generic structure confirmed by fetching real production Senheng product
// URLs during this investigation — a WooCommerce/Yoast SEO Product schema
// with NO top-level `Offer.price` at all, only two `priceSpecification`
// entries (current, then a `priceType: "...ListPrice"` entry) — a
// genuinely generic schema.org pattern (PriceTypeEnumeration), not a
// Senheng-only shape. Field/class names below are deliberately generic
// (never "senheng"/retailer-named).
// -----------------------------------------------------------------------------

/** (J) JSON-LD Product/Offer with NO top-level `price` field — current + reference price live ONLY in `priceSpecification`, distinguished by `priceType`. Confirmed real production shape (see this file's own doc). */
export const JSON_LD_PRICE_SPECIFICATION_ONLY_HTML = `<!doctype html><html><head>
<title>10kg Washer Dryer</title>
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Product",
      "name": "10kg Washer Dryer",
      "sku": "WD-100-A357S8",
      "offers": [
        {
          "@type": "Offer",
          "priceSpecification": [
            { "@type": "UnitPriceSpecification", "price": "3199.00", "priceCurrency": "MYR" },
            { "@type": "UnitPriceSpecification", "price": "4999.00", "priceCurrency": "MYR", "priceType": "https://schema.org/ListPrice" }
          ],
          "availability": "https://schema.org/InStock"
        }
      ]
    }
  ]
}
</script>
</head><body></body></html>`;

/** (J variant) Same production-confirmed shape, but genuinely unavailable — for the availability-precedence fixture (Part 17 G). */
export const JSON_LD_PRICE_SPECIFICATION_OUT_OF_STOCK_HTML = `<!doctype html><html><head>
<title>Faber Stand Fan</title>
<script type="application/ld+json">
{
  "@type": "Product",
  "name": "Faber Stand Fan",
  "sku": "FBR-FSF3616WH",
  "offers": {
    "@type": "Offer",
    "priceSpecification": [
      { "@type": "UnitPriceSpecification", "price": "129.00", "priceCurrency": "MYR" },
      { "@type": "UnitPriceSpecification", "price": "236.00", "priceCurrency": "MYR", "priceType": "https://schema.org/ListPrice" }
    ],
    "availability": "https://schema.org/OutOfStock"
  }
}
</script>
</head><body></body></html>`;

/** (K) Generic embedded product JSON with finalPrice/oldPrice on the SAME object — Part 17 fixture B. */
export const EMBEDDED_JSON_FINAL_OLD_PRICE_HTML = `<!doctype html><html><head><title>Air Fryer Oven</title></head><body>
<script type="application/json" id="product-data">
{ "title": "Air Fryer Oven", "sku": "AFO-1200", "finalPrice": "3199.00", "oldPrice": "4999.00", "currency": "MYR", "availability": "InStock" }
</script>
</body></html>`;

/** (L) Generic Magento/platform-style price markup — `data-price-type`/`data-price-amount` pairs on the same element, current AND old price. No JSON-LD/embedded-JSON at all, so this exercises the last-resort platform-price fallback directly — Part 17 fixture C. */
export const MAGENTO_STYLE_PRICE_WRAPPER_HTML = `<!doctype html><html><head><title>Front Load Washer</title></head><body>
<h1>Front Load Washer</h1>
<div class="price-box">
  <span class="price-wrapper" data-price-type="finalPrice" data-price-amount="3199.00"><span class="price">RM3,199.00</span></span>
  <span class="price-wrapper" data-price-type="oldPrice" data-price-amount="4999.00"><span class="price">RM4,999.00</span></span>
</div>
</body></html>`;

/** (M) A related/recommended-product block with its own visible price, positioned BEFORE the primary product's own price in document order — must never be picked up as the primary product's current price (Part 17 fixture D). Primary product price lives in JSON-LD, exactly as production pages do; the related-product markup is decoration only, never structured Product/Offer data. */
export const RELATED_PRODUCT_PRICE_BEFORE_PRIMARY_HTML = `<!doctype html><html><head>
<title>Stand Mixer</title>
<script type="application/ld+json">
{ "@type": "Product", "name": "Stand Mixer", "sku": "SM-500", "offers": { "@type": "Offer", "priceSpecification": [{ "@type": "UnitPriceSpecification", "price": "3199.00", "priceCurrency": "MYR" }], "availability": "https://schema.org/InStock" } }
</script>
</head><body>
<div class="related-products">
  <div class="related-product-card"><span class="price">RM999.00</span> Recommended Blender</div>
</div>
<h1>Stand Mixer</h1>
</body></html>`;

/** (N) Installment-only page — no full price anywhere, only a monthly amount. currentPrice must stay null, never become the installment figure (Part 17 fixture F). */
export const INSTALLMENT_ONLY_NO_FULL_PRICE_HTML = `<!doctype html><html><head><title>Premium Air Conditioner</title></head><body>
<h1>Premium Air Conditioner</h1>
<div class="installment">As low as RM133.00/month for 24 months</div>
</body></html>`;
