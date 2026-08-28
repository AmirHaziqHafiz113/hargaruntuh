/**
 * Pure JSON-LD (schema.org) builders for public pages. No database, no
 * Next.js request APIs — callers (product/category pages) already have the
 * data loaded and pass it in directly.
 *
 * Every rule below exists specifically so a page can NEVER emit invalid or
 * fabricated structured data:
 *   - a field is included only when the underlying value is present AND
 *     valid (finite, in-range, a safe absolute http(s) URL where relevant);
 *     otherwise it is omitted entirely, never emitted as null/NaN/"".
 *   - nothing here invents a rating, review count, price, or availability
 *     that wasn't actually supplied.
 *   - serializeJsonLd() escapes `<` so a title/description containing
 *     "</script>"-shaped text can never break out of the embedding
 *     <script type="application/ld+json"> tag.
 */

import { safeImageUrl } from "./metadata";

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

const MIN_RATING = 0;
const MAX_RATING = 5;

/** schema.org's own `availability` enum values Cheapskit can reliably map to — see mapAvailability. Anything else (an adapter-specific string this map doesn't recognize) is omitted rather than guessed. */
const AVAILABILITY_SCHEMA_URLS: Record<string, string> = {
  in_stock: "https://schema.org/InStock",
  out_of_stock: "https://schema.org/OutOfStock",
  low_stock: "https://schema.org/LimitedAvailability",
};

function mapAvailability(stockStatus: string | null | undefined): string | undefined {
  if (!stockStatus) {
    return undefined;
  }

  return AVAILABILITY_SCHEMA_URLS[stockStatus.trim().toLowerCase()];
}

export interface ProductOfferInput {
  price: number;
  currency: string;
  /** Absolute URL — the affiliate redirect (/go/{listingId}) when one exists for this listing, otherwise the canonical product URL. Never a raw marketplace/affiliate URL taken as-is (see the product page, which resolves this through /go itself). */
  url: string;
  stockStatus?: string | null;
}

export interface ProductRatingInput {
  value: number;
  reviewCount: number;
}

export interface ProductSchemaInput {
  name: string;
  description?: string | null;
  /** Absolute URL of the product's own image, when known. */
  imageUrl?: string | null;
  brand?: string | null;
  /** Absolute canonical URL of this product's own page. */
  canonicalUrl: string;
  /** Null when the product currently has no active listing to offer. */
  offer?: ProductOfferInput | null;
  /** Null when there is no rating, no review count, or either is out of a sane range. */
  rating?: ProductRatingInput | null;
}

export interface JsonLdOffer {
  "@type": "Offer";
  price: string;
  priceCurrency: string;
  url: string;
  availability?: string;
}

export interface JsonLdAggregateRating {
  "@type": "AggregateRating";
  ratingValue: number;
  reviewCount: number;
}

export interface JsonLdProduct {
  "@context": "https://schema.org";
  "@type": "Product";
  name: string;
  description?: string;
  image?: string[];
  brand?: { "@type": "Brand"; name: string };
  offers?: JsonLdOffer;
  aggregateRating?: JsonLdAggregateRating;
}

/**
 * Builds a schema.org Product node. Every optional field is independently
 * validated and omitted (never emitted with a fabricated or invalid value)
 * when its input is missing or doesn't hold up:
 *   - `image`: only a safe, absolute http(s) URL (see safeImageUrl).
 *   - `brand`: only a non-blank string.
 *   - `offers`: only when `offer` is given AND its `price` is a finite,
 *     non-negative number. `availability` inside it is further omitted
 *     unless `stockStatus` maps to a known schema.org value (mapAvailability).
 *   - `aggregateRating`: only when BOTH `rating.value` is finite and within
 *     [0, 5] AND `rating.reviewCount` is a finite integer >= 1 — a rating
 *     with zero backing reviews is not a valid aggregate rating to publish.
 */
export function buildProductSchema(input: ProductSchemaInput): JsonLdProduct {
  const schema: JsonLdProduct = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: input.name,
  };

  if (input.description && input.description.trim().length > 0) {
    schema.description = input.description.trim();
  }

  const image = safeImageUrl(input.imageUrl);

  if (image) {
    schema.image = [image];
  }

  if (input.brand && input.brand.trim().length > 0) {
    schema.brand = { "@type": "Brand", name: input.brand.trim() };
  }

  if (input.offer && isFiniteNumber(input.offer.price) && input.offer.price >= 0 && input.offer.currency) {
    const availability = mapAvailability(input.offer.stockStatus);

    schema.offers = {
      "@type": "Offer",
      price: String(input.offer.price),
      priceCurrency: input.offer.currency,
      url: input.offer.url,
      ...(availability ? { availability } : {}),
    };
  }

  if (
    input.rating &&
    isFiniteNumber(input.rating.value) &&
    input.rating.value >= MIN_RATING &&
    input.rating.value <= MAX_RATING &&
    Number.isInteger(input.rating.reviewCount) &&
    input.rating.reviewCount >= 1
  ) {
    schema.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: input.rating.value,
      reviewCount: input.rating.reviewCount,
    };
  }

  return schema;
}

export interface BreadcrumbItem {
  name: string;
  /** Absolute URL. */
  url: string;
}

export interface JsonLdBreadcrumbList {
  "@context": "https://schema.org";
  "@type": "BreadcrumbList";
  itemListElement: Array<{
    "@type": "ListItem";
    position: number;
    name: string;
    item: string;
  }>;
}

/** Builds a schema.org BreadcrumbList from an already-ordered list of {name, url} — e.g. Home -> category -> product. Empty/blank names are dropped rather than emitted. */
export function buildBreadcrumbSchema(items: readonly BreadcrumbItem[]): JsonLdBreadcrumbList {
  const usable = items.filter((item) => item.name.trim().length > 0);

  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: usable.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

/**
 * Safely serializes a JSON-LD value for embedding in a
 * `<script type="application/ld+json">` tag. Escapes `<` as `<` so a
 * value containing "</script>"-shaped text (e.g. a marketplace-supplied
 * product title) can never terminate the script tag early — the standard
 * defense for embedding untrusted-origin JSON in HTML.
 */
export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}
