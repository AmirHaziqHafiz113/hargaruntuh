/**
 * Extracts product facts from an already-fetched Shopee product page.
 *
 * Deliberately conservative: only reads well-known, structurally
 * unambiguous signals (Open Graph / itemprop meta tags, `application/ld+json`
 * Product/Offer structured data) — never a generic "biggest number on the
 * page" heuristic, never voucher/cashback/coin/installment/"up to X%"
 * marketing banners. A field with no reliable source is left null rather
 * than guessed (task's own "do not fake product facts" requirement).
 *
 * Shopee's product pages are a client-rendered SPA — a plain HTTP GET (no
 * JS execution, by design; see http.ts's own doc) will very often return a
 * shell with only title/image metadata and no price at all. That is an
 * EXPECTED, honest outcome here, not a bug: the caller (analyze.ts) treats
 * a missing currentPrice as NEEDS_PRODUCT_DATA rather than inventing one.
 */

export interface ExtractedShopeeFacts {
  title: string | null;
  imageUrl: string | null;
  currentPrice: number | null;
  /** The page's own reference/original/"was" price — a marketplace CLAIM. Never derived from a discount-percent badge alone. */
  referencePrice: number | null;
  currency: string | null;
  shopName: string | null;
  /** Best-effort in-stock/out-of-stock signal from structured data only. */
  availability: "in_stock" | "out_of_stock" | null;
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function extractMetaContent(html: string, attr: "property" | "name" | "itemprop", key: string): string | null {
  const pattern = new RegExp(
    `<meta[^>]+${attr}=["']${key}["'][^>]+content=["']([^"']*)["']`,
    "i"
  );
  const reversedPattern = new RegExp(
    `<meta[^>]+content=["']([^"']*)["'][^>]+${attr}=["']${key}["']`,
    "i"
  );

  const match = pattern.exec(html) ?? reversedPattern.exec(html);

  return match ? decodeHtmlEntities(match[1]).trim() || null : null;
}

function parsePositiveFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? value : null;
  }

  if (typeof value === "string") {
    const cleaned = value.replace(/[^0-9.]/g, "");
    const parsed = Number.parseFloat(cleaned);

    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }

  return null;
}

interface JsonLdOffer {
  price?: unknown;
  priceCurrency?: unknown;
  availability?: unknown;
  highPrice?: unknown;
}

interface JsonLdProduct {
  "@type"?: unknown;
  name?: unknown;
  image?: unknown;
  offers?: JsonLdOffer | JsonLdOffer[] | unknown;
  brand?: { name?: unknown } | unknown;
}

function firstOffer(offers: JsonLdProduct["offers"]): JsonLdOffer | null {
  if (Array.isArray(offers)) {
    return (offers.find((entry) => entry && typeof entry === "object") as JsonLdOffer | undefined) ?? null;
  }

  return offers && typeof offers === "object" ? (offers as JsonLdOffer) : null;
}

function findProductNode(node: unknown): JsonLdProduct | null {
  if (Array.isArray(node)) {
    for (const entry of node) {
      const found = findProductNode(entry);

      if (found) {
        return found;
      }
    }

    return null;
  }

  if (node && typeof node === "object") {
    const record = node as Record<string, unknown>;
    const type = record["@type"];
    const typeMatches =
      type === "Product" || (Array.isArray(type) && type.includes("Product"));

    if (typeMatches) {
      return record as JsonLdProduct;
    }

    if (Array.isArray(record["@graph"])) {
      return findProductNode(record["@graph"]);
    }
  }

  return null;
}

/** Parses every `application/ld+json` block and returns the first Product node found, if any. Malformed JSON is skipped, never thrown. */
function extractJsonLdProduct(html: string): JsonLdProduct | null {
  const blockPattern = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;

  while ((match = blockPattern.exec(html)) !== null) {
    try {
      const parsed: unknown = JSON.parse(match[1].trim());
      const product = findProductNode(parsed);

      if (product) {
        return product;
      }
    } catch {
      continue;
    }
  }

  return null;
}

function availabilityFromJsonLd(value: unknown): ExtractedShopeeFacts["availability"] {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.toLowerCase();

  if (normalized.includes("outofstock")) {
    return "out_of_stock";
  }

  if (normalized.includes("instock")) {
    return "in_stock";
  }

  return null;
}

export function extractShopeeProductFacts(html: string): ExtractedShopeeFacts {
  const product = extractJsonLdProduct(html);
  const offer = product ? firstOffer(product.offers) : null;

  const ogTitle = extractMetaContent(html, "property", "og:title");
  const titleFromJsonLd = typeof product?.name === "string" ? product.name.trim() : null;

  const ogImage = extractMetaContent(html, "property", "og:image");
  const imageFromJsonLd =
    typeof product?.image === "string"
      ? product.image
      : Array.isArray(product?.image) && typeof product.image[0] === "string"
        ? (product.image[0] as string)
        : null;

  const priceMeta =
    extractMetaContent(html, "property", "product:price:amount") ??
    extractMetaContent(html, "property", "og:price:amount") ??
    extractMetaContent(html, "itemprop", "price");
  const referencePriceMeta = extractMetaContent(html, "property", "product:original_price:amount");
  const currencyMeta =
    extractMetaContent(html, "property", "product:price:currency") ??
    extractMetaContent(html, "property", "og:price:currency") ??
    (typeof offer?.priceCurrency === "string" ? offer.priceCurrency : null);

  const shopNameMeta = extractMetaContent(html, "property", "og:site_name");

  return {
    title: titleFromJsonLd ?? ogTitle ?? null,
    imageUrl: imageFromJsonLd ?? ogImage ?? null,
    currentPrice: parsePositiveFiniteNumber(offer?.price) ?? parsePositiveFiniteNumber(priceMeta),
    // `offer.highPrice` (a JSON-LD AggregateOffer range ceiling across
    // variants) is deliberately never used as a reference/"was" price — it
    // describes variant price spread, not a discount claim.
    referencePrice: parsePositiveFiniteNumber(referencePriceMeta),
    currency: currencyMeta ? currencyMeta.toUpperCase() : null,
    shopName: shopNameMeta,
    availability: availabilityFromJsonLd(offer?.availability),
  };
}
