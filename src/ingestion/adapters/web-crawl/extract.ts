/**
 * Generic product-page extractor. Structured evidence only — no AI/LLM
 * extraction, no JavaScript execution, no browser automation, no
 * retailer-specific CSS selectors or names anywhere in this file. Every
 * check here is a regex/string scan over the raw HTML string the caller
 * already fetched (via discovery/fetch.ts's safeFetchText) — consistent
 * with discovery/html-links.ts's own established approach, and it means
 * malformed HTML/JSON never throws, it just yields fewer matches.
 *
 * REWRITTEN after real cross-retailer testing exposed a modeling flaw:
 * the old design required BOTH a title AND a valid price from the SAME
 * tier before it would recognize a product at all, so a confirmed,
 * genuinely real product with a hidden/out-of-stock/missing price came
 * back as "Extraction Failed". This version separates three concerns
 * (see types.ts's own doc):
 *
 *   - Metadata extraction (this file): a chain of STRATEGIES, tried in
 *     priority order, each gathering whatever facts it can — a strategy
 *     "wins" once it supplies a title; nothing below it is even tried.
 *     Price is one of the facts a strategy MAY supply, never a
 *     requirement for the strategy to count.
 *   - Product confirmation (confirm.ts): scored from STRUCTURAL evidence
 *     only (type declarations, URL shape, presence of supporting
 *     signals) — computed independently of, and never gated on, price.
 *   - Price observability (price.ts): classified independently from
 *     whatever price facts the winning strategy (if any) supplied.
 *
 * Strategy priority (task item 5): JSON-LD Product -> schema.org
 * microdata Product -> OpenGraph/product meta tags -> generic embedded
 * product JSON (`<script type="application/json">`, keyed on recognizable
 * names like title/price/sku — never a scan of arbitrary JavaScript for
 * random numbers) -> conservative semantic HTML fallback (H1/<title>,
 * loose microdata itemprops).
 *
 * EXTENSION POINT for future generic e-commerce-platform strategies or a
 * retailer-specific override (task item 6/17 — explicitly NOT built in
 * this phase): a `ProductExtractionStrategy`-shaped module (name +
 * extract(html, pageUrl, context) -> StrategyFacts | null) could be
 * inserted into the `STRATEGY_CHAIN` array below at whatever priority is
 * appropriate — no changes needed to confirm.ts, price.ts, normalize.ts,
 * or collector.ts. None exists yet; every source uses this one generic
 * chain.
 *
 * Architectural honesty (task item 7): no static HTML extractor can
 * guarantee recognition of every retailer. Some sites render products
 * only via client-side JavaScript, call internal APIs after page load, or
 * sit behind anti-bot protection — none of that is solvable by adding
 * more regex strategies here. A future browser-rendering or approved-API
 * strategy is the honest next step for those sites, not attempted now.
 */

import { confirmProduct } from "./confirm";
import { classifyPageUrl } from "./discovery/classify";
import { isWithinSourceScope, normalizeCandidateUrl } from "./discovery/url";
import { assessPriceObservability } from "./price";
import type { AvailabilityStatus, ExtractionMethod, RetailerCatalogItem, RetailerProductExtractionResult } from "./types";

const DEFAULT_CURRENCY = "MYR";

export interface ExtractionContext {
  /** The retailer's configured hostname — canonical URLs outside this scope are rejected, same rule discovery/url.ts already enforces. */
  hostname: string;
  /** The retailer's own stable merchant id (task item 9) — supplied by the caller (collector.ts), never derived from page content, since it is a source-level fact, not a per-page one. */
  externalMerchantId: string;
}

// -----------------------------------------------------------------------------
// Small shared helpers
// -----------------------------------------------------------------------------

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .trim();
}

function stripTags(value: string): string {
  return value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Parses a money amount from a number or a loosely-formatted string (`"RM
 * 1,299.00"`, `"1299"`, `1299.5`). Returns null for anything that isn't a
 * finite, non-negative amount — never a fabricated fallback like 0.
 */
export function parseMoneyAmount(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw >= 0 ? raw : null;
  }

  if (typeof raw !== "string") {
    return null;
  }

  // The comma-grouped alternative requires AT LEAST one ",ddd" group so it
  // only wins for an actually comma-formatted number ("1,299.00"); without
  // that "+", a plain "1999.00" would wrongly match just "199" (a bare
  // \d{1,3} greedily taking only its first 3 digits before the regex
  // engine gives up on the rest of that alternative and stops, never
  // trying the second one).
  const match = raw.match(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/);

  if (!match) {
    return null;
  }

  const numeric = Number(match[0].replace(/,/g, ""));

  return Number.isFinite(numeric) && numeric >= 0 ? numeric : null;
}

/**
 * Schema.org URLs (`https://schema.org/OutOfStock`) and common generic text
 * equivalents both collapse to these five values (task item 12). Never
 * throws, never guesses beyond a clear textual match.
 *
 * Exported for reuse by src/watcher/product-card-extractor.ts, which needs
 * the exact same raw-availability-text normalization for a listing page's
 * many embedded Product/Offer nodes — never re-derived independently.
 */
export function normalizeAvailability(raw: string | null): AvailabilityStatus {
  if (!raw) {
    return "unknown";
  }

  const trimmed = raw.trim();
  const lastSlash = trimmed.lastIndexOf("/");
  const withoutUrlPrefix = (lastSlash >= 0 ? trimmed.slice(lastSlash + 1) : trimmed).toLowerCase().replace(/[\s_-]+/g, "");

  if (withoutUrlPrefix.includes("outofstock") || withoutUrlPrefix.includes("soldout")) {
    return "out_of_stock";
  }

  if (withoutUrlPrefix.includes("instock") || withoutUrlPrefix === "available") {
    return "in_stock";
  }

  if (withoutUrlPrefix.includes("preorder")) {
    return "preorder";
  }

  if (withoutUrlPrefix.includes("backorder")) {
    return "backorder";
  }

  return "unknown";
}

function safePathname(url: string): string | null {
  try {
    return new URL(url).pathname;
  } catch {
    return null;
  }
}

/** Keeps everything before the LAST " | " separator when one exists — the common "Product Name | Site Name" convention. Deliberately does NOT split on hyphens/dashes: those appear constantly inside real product names ("USB-C to USB Adapter", "A55 - 256GB") and splitting on them risks mutilating a legitimate title (task item 11's own explicit warning). */
function stripTitleSuffix(title: string | null): string | null {
  if (!title) {
    return null;
  }

  const pipeIndex = title.lastIndexOf(" | ");

  if (pipeIndex > 0) {
    const candidate = title.slice(0, pipeIndex).trim();

    if (candidate.length > 0) {
      return candidate;
    }
  }

  return title;
}

// -----------------------------------------------------------------------------
// Canonical URL
// -----------------------------------------------------------------------------

/**
 * `<link rel="canonical">`, accepted only when it resolves to a valid
 * http(s) URL within the retailer's own scope — reuses discovery/url.ts's
 * SAME safety checks discovery already applies to every candidate URL.
 * Anything else (missing, malformed, or pointing at a different domain)
 * falls back to the already-known-safe discovered page URL.
 */
function resolveCanonicalUrl(html: string, pageUrl: string, hostname: string): string | null {
  const tagMatch = html.match(/<link\b[^>]*\brel\s*=\s*["']canonical["'][^>]*>/i);

  if (!tagMatch) {
    return null;
  }

  const hrefMatch = tagMatch[0].match(/\bhref\s*=\s*["']([^"']+)["']/i);

  if (!hrefMatch) {
    return null;
  }

  const resolved = normalizeCandidateUrl(decodeEntities(hrefMatch[1]), pageUrl);

  if (!resolved.ok || !isWithinSourceScope(resolved.value.hostname, hostname)) {
    return null;
  }

  return resolved.value.href;
}

// -----------------------------------------------------------------------------
// Reference/old price — conservative by construction: only whitelisted,
// unambiguous "this is a former price" signals are ever checked.
// Installment amounts, shipping, member pricing, and discount/savings
// text never appear in this whitelist, so they cannot match no matter how
// they're phrased on the page.
// -----------------------------------------------------------------------------

const REFERENCE_PRICE_CLASS_TOKENS = "was-price|original-price|old-price|list-price|rrp|strikethrough|compare-at-price";

const REFERENCE_PRICE_PATTERNS = [
  /<del\b[^>]*>([\s\S]*?)<\/del>/i,
  /<s\b[^>]*>([\s\S]*?)<\/s>/i,
  new RegExp(`<(span|div|p|small)\\b[^>]*class\\s*=\\s*["'][^"']*(?:${REFERENCE_PRICE_CLASS_TOKENS})[^"']*["'][^>]*>([\\s\\S]*?)<\\/\\1>`, "i"),
];

/**
 * Raw-HTML `<del>`/`<s>`/whitelisted-class scan — the LAST-resort fallback,
 * tried only when the structured strategy above (extractStructuredReferencePrice)
 * found nothing on the SAME node/object that supplied currentPrice. Scans the
 * whole page, so it is inherently less product-scoped than the structured
 * path; still conservative (same whitelist as before).
 */
function extractReferencePrice(html: string): number | null {
  for (const pattern of REFERENCE_PRICE_PATTERNS) {
    const match = html.match(pattern);
    const captured = match ? match[match.length - 1] : null;

    if (captured) {
      const price = parseMoneyAmount(stripTags(captured));

      if (price !== null) {
        return price;
      }
    }
  }

  return null;
}

/**
 * Generic, retailer-agnostic field names real e-commerce platforms use for a
 * product's own former/list/original price, distinct from its current
 * selling price — Shopify's `compareAtPrice`, WooCommerce/Magento-style
 * `regularPrice`/`regular_price`, and common retail-feed conventions
 * (`msrp`, `rrp`, `listPrice`, `originalPrice`, `wasPrice`, `strikePrice`).
 * Deliberately does NOT include `highPrice`/`lowPrice` — those are
 * schema.org `AggregateOffer` fields describing a price RANGE across
 * variants, not a before/after price for one specific offer; treating them
 * as a reference price would risk a false "discount" for a product that
 * simply has multiple variants at different prices (Step 0 follow-up Part
 * 5's own "if ambiguous, leave null" rule). No retailer-specific name
 * appears here — every key is a documented, cross-platform convention.
 */
const GENERIC_REFERENCE_PRICE_KEYS = [
  "compareAtPrice",
  "compare_at_price",
  "listPrice",
  "list_price",
  "regularPrice",
  "regular_price",
  "originalPrice",
  "original_price",
  "wasPrice",
  "was_price",
  "strikePrice",
  "strikethroughPrice",
  "msrp",
  "rrp",
];

/** Checks ONE object (an Offer, or a generic embedded-JSON product object) for any of GENERIC_REFERENCE_PRICE_KEYS — never a page-wide scan, so it is exactly as product-scoped as whatever field supplied currentPrice from the SAME object. */
function extractGenericReferencePriceFromObject(obj: Record<string, unknown>): number | null {
  for (const key of GENERIC_REFERENCE_PRICE_KEYS) {
    if (key in obj) {
      const parsed = parseMoneyAmount(obj[key]);

      if (parsed !== null) {
        return parsed;
      }
    }
  }

  return null;
}

/**
 * Structured reference-price lookup for a JSON-LD Product node's `offers`
 * (single object or array, same shape extractOfferFacts already tolerates)
 * — checked BEFORE the node itself, since a price is more likely to be
 * scoped correctly on the specific offer than restated at the product
 * level. Returns the first offer that has ANY of the generic keys parse
 * successfully; never invents a value when none is present (Part 5: "if
 * ambiguous, leave null").
 */
function extractOfferReferencePrice(offersRaw: unknown): number | null {
  const candidates = Array.isArray(offersRaw) ? offersRaw : [offersRaw];

  for (const candidate of candidates) {
    if (candidate === null || typeof candidate !== "object") {
      continue;
    }

    const found = extractGenericReferencePriceFromObject(candidate as Record<string, unknown>);

    if (found !== null) {
      return found;
    }
  }

  return null;
}

// -----------------------------------------------------------------------------
// Structural "is this a product" signals — checked INDEPENDENTLY of which
// strategy ends up supplying the title (task item 2: "use multiple
// independent signals").
// -----------------------------------------------------------------------------

function hasMicrodataProductType(html: string): boolean {
  return /\bitemtype\s*=\s*["'](?:https?:)?\/\/schema\.org\/Product\/?["']/i.test(html);
}

function hasOgTypeProduct(html: string): boolean {
  const value = extractMetaContent(html, "og:type");

  return value !== null && value.trim().toLowerCase() === "product";
}

// -----------------------------------------------------------------------------
// One shared shape every strategy below produces.
// -----------------------------------------------------------------------------

interface StrategyFacts {
  title: string | null;
  sku: string | null;
  /** A structured `productID`-shaped identifier — only trusted when it does NOT look like a URL (a URL there would just restate the canonical-URL fallback under a different field name). */
  structuredId: string | null;
  brand: string | null;
  image: string | null;
  category: string | null;
  /** Raw (possibly schema.org-URL-shaped) availability text — normalized once, centrally, in the orchestration below. */
  availabilityRaw: string | null;
  currentPrice: number | null;
  /** True when a price-shaped field existed but did not parse — see price.ts's "ambiguous" status. */
  priceFieldPresentButUnparseable: boolean;
  currency: string | null;
  /**
   * Structured former/list/original price, when the SAME node/object that
   * supplied currentPrice also carried a generic reference-price field
   * (GENERIC_REFERENCE_PRICE_KEYS, below) — null when it did not. Only the
   * json-ld and embedded-json strategies ever populate this; microdata/
   * meta/heuristic leave it null (no established generic field convention
   * for those found in real usage) and rely entirely on the raw-HTML
   * `<del>`/`<s>`/whitelisted-class fallback (extractReferencePrice) below.
   */
  referencePrice: number | null;
}

// -----------------------------------------------------------------------------
// Strategy 1: JSON-LD Product
// -----------------------------------------------------------------------------

const JSON_LD_SCRIPT_PATTERN = /<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

/**
 * Exported for reuse by src/watcher/product-card-extractor.ts, which needs
 * the SAME raw JSON-LD script-block extraction to build its own node
 * collector (one that additionally unwraps `ItemList.itemListElement`, a
 * shape this single-product extractor has no reason to handle) — never a
 * second regex pattern for the same `<script type="application/ld+json">`
 * scan.
 */
export function extractJsonLdBlocks(html: string): string[] {
  const blocks: string[] = [];
  let match: RegExpExecArray | null;

  JSON_LD_SCRIPT_PATTERN.lastIndex = 0;

  while ((match = JSON_LD_SCRIPT_PATTERN.exec(html)) !== null) {
    blocks.push(match[1]);
  }

  return blocks;
}

function hasSchemaType(node: unknown, type: string): node is Record<string, unknown> {
  if (node === null || typeof node !== "object") {
    return false;
  }

  const value = (node as Record<string, unknown>)["@type"];

  if (typeof value === "string") {
    return value === type;
  }

  return Array.isArray(value) && value.includes(type);
}

/** Flattens `@graph` arrays and top-level arrays — supports single object, array, and @graph forms. */
function collectJsonLdNodes(root: unknown, out: unknown[]): void {
  if (Array.isArray(root)) {
    for (const entry of root) {
      collectJsonLdNodes(entry, out);
    }

    return;
  }

  if (root !== null && typeof root === "object") {
    const graph = (root as Record<string, unknown>)["@graph"];

    if (Array.isArray(graph)) {
      collectJsonLdNodes(graph, out);
    }

    out.push(root);
  }
}

/**
 * Finds every JSON-LD `Product` node across every script block on the
 * page. A malformed block (invalid JSON) is skipped, never fails the
 * whole extraction.
 *
 * Exported for reuse by src/watcher/product-card-extractor.ts, which reuses
 * this exact same "one Product JSON-LD block per card" pattern (very common
 * on real listing/deal pages) as its primary product-card signal source —
 * it separately also handles the ItemList-wrapped variant, which this
 * single-product-page extractor never needs.
 */
export function findJsonLdProductNodes(html: string): Array<Record<string, unknown>> {
  const products: Array<Record<string, unknown>> = [];

  for (const block of extractJsonLdBlocks(html)) {
    let parsed: unknown;

    try {
      parsed = JSON.parse(block);
    } catch {
      continue;
    }

    const nodes: unknown[] = [];

    collectJsonLdNodes(parsed, nodes);

    for (const node of nodes) {
      if (hasSchemaType(node, "Product")) {
        products.push(node);
      }
    }
  }

  return products;
}

export interface OfferFacts {
  price: number | null;
  priceCurrency: string | null;
  /** Raw, un-normalized. */
  availability: string | null;
  priceFieldPresent: boolean;
}

/**
 * Supports both a single Offer object and an offers array. Gathers the
 * BEST available fact for each field independently across every offer —
 * an out-of-stock offer with no parseable price no longer causes its
 * availability to be lost just because a later offer (if any) supplied a
 * price. When multiple offers have a parseable price, the first one wins
 * (a conservative, documented policy, not an attempt to guess "best" or
 * "in stock").
 */
/**
 * Exported for reuse by src/watcher/product-card-extractor.ts — the SAME
 * strict, single-vs-array-tolerant Offer price/availability parsing this
 * file's own single-product JSON-LD strategy uses, never a second,
 * independently-written price reader (task item 4's own "reuse existing
 * strict price parsing" instruction).
 */
export function extractOfferFacts(offersRaw: unknown): OfferFacts {
  const candidates = Array.isArray(offersRaw) ? offersRaw : [offersRaw];

  let price: number | null = null;
  let priceCurrency: string | null = null;
  let availability: string | null = null;
  let priceFieldPresent = false;

  for (const candidate of candidates) {
    if (candidate === null || typeof candidate !== "object") {
      continue;
    }

    const offer = candidate as Record<string, unknown>;

    if (Object.prototype.hasOwnProperty.call(offer, "price")) {
      priceFieldPresent = true;
    }

    if (price === null) {
      const parsed = parseMoneyAmount(offer.price);

      if (parsed !== null) {
        price = parsed;
        priceCurrency = typeof offer.priceCurrency === "string" ? offer.priceCurrency.trim().toUpperCase() : null;
      }
    }

    if (availability === null && typeof offer.availability === "string") {
      availability = offer.availability;
    }
  }

  return { price, priceCurrency, availability, priceFieldPresent };
}

function extractBrandName(raw: unknown): string | null {
  if (typeof raw === "string") {
    return raw.trim() || null;
  }

  if (raw !== null && typeof raw === "object") {
    const name = (raw as Record<string, unknown>).name;

    return typeof name === "string" ? name.trim() || null : null;
  }

  return null;
}

function extractImageUrl(raw: unknown): string | null {
  if (typeof raw === "string") {
    return raw.trim() || null;
  }

  if (Array.isArray(raw)) {
    for (const entry of raw) {
      const resolved = extractImageUrl(entry);

      if (resolved) {
        return resolved;
      }
    }

    return null;
  }

  if (raw !== null && typeof raw === "object") {
    const url = (raw as Record<string, unknown>).url;

    return typeof url === "string" ? url.trim() || null : null;
  }

  return null;
}

function extractStructuredProductId(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }

  const trimmed = raw.trim();

  return trimmed.length > 0 && !/^https?:\/\//i.test(trimmed) ? trimmed : null;
}

function gatherJsonLdFacts(nodes: Array<Record<string, unknown>>, html: string): StrategyFacts | null {
  if (nodes.length === 0) {
    return null;
  }

  const node = nodes[0];
  const offer = extractOfferFacts(node.offers);
  const sku = typeof node.sku === "string" && node.sku.trim().length > 0 ? node.sku.trim() : null;
  // Offer-scoped first (most specific to the actual current price), then
  // the Product node itself (some feeds restate list/original price at the
  // product level rather than per-offer) — both are the SAME node this
  // strategy already trusts for title/price, never a page-wide scan.
  const referencePrice = extractOfferReferencePrice(node.offers) ?? extractGenericReferencePriceFromObject(node);

  return {
    title: typeof node.name === "string" && node.name.trim().length > 0 ? node.name.trim() : null,
    sku,
    structuredId: sku ? null : extractStructuredProductId(node.productID),
    brand: extractBrandName(node.brand),
    image: extractImageUrl(node.image) ?? extractMetaContent(html, "og:image"),
    category: typeof node.category === "string" ? node.category.trim() || null : null,
    availabilityRaw: offer.availability,
    currentPrice: offer.price,
    priceFieldPresentButUnparseable: offer.priceFieldPresent && offer.price === null,
    currency: offer.priceCurrency,
    referencePrice,
  };
}

// -----------------------------------------------------------------------------
// Strategy 2: schema.org microdata Product
// -----------------------------------------------------------------------------

/** Microdata `itemprop="X" content="Y"` only — never an element's inner text for a price, which risks picking up surrounding formatting/currency noise as part of the "value". */
function extractMicrodataContent(html: string, itemprop: string): string | null {
  const pattern = new RegExp(`<[^>]+itemprop\\s*=\\s*["']${itemprop}["'][^>]*\\bcontent\\s*=\\s*["']([^"']*)["']`, "i");
  const match = html.match(pattern);

  return match ? decodeEntities(match[1]) || null : null;
}

function extractMicrodataText(html: string, itemprop: string): string | null {
  const withContent = extractMicrodataContent(html, itemprop);

  if (withContent) {
    return withContent;
  }

  const pattern = new RegExp(`<[^>]+itemprop\\s*=\\s*["']${itemprop}["'][^>]*>([\\s\\S]*?)<\\/[^>]+>`, "i");
  const match = html.match(pattern);

  return match ? decodeEntities(stripTags(match[1])) || null : null;
}

/**
 * Requires an actual `itemtype=".../Product"` declaration somewhere on the
 * page — this is what distinguishes a genuine schema.org Product from a
 * page with loose, unrelated microdata `itemprop`s floating around (that
 * weaker case is the heuristic strategy's job, below). Field extraction
 * itself is still unscoped regex (a known, documented limitation — it
 * does not verify a given itemprop sits INSIDE the Product's own itemscope
 * element), same as the codebase's existing HTML-scanning approach
 * elsewhere.
 */
function gatherMicrodataFacts(html: string): StrategyFacts | null {
  if (!hasMicrodataProductType(html)) {
    return null;
  }

  const title = extractMicrodataText(html, "name");
  const priceRaw = extractMicrodataContent(html, "price");
  const currentPrice = parseMoneyAmount(priceRaw);

  return {
    title,
    sku: extractMicrodataContent(html, "sku"),
    structuredId: null,
    brand: extractMicrodataText(html, "brand"),
    image: extractMicrodataContent(html, "image"),
    category: null,
    availabilityRaw: extractMicrodataContent(html, "availability"),
    currentPrice,
    priceFieldPresentButUnparseable: priceRaw !== null && currentPrice === null,
    currency: extractMicrodataContent(html, "priceCurrency"),
    referencePrice: null,
  };
}

// -----------------------------------------------------------------------------
// Strategy 3: OpenGraph / product meta tags
// -----------------------------------------------------------------------------

function extractMetaContent(html: string, key: string): string | null {
  const pattern = new RegExp(
    `<meta\\b[^>]*(?:property|name)\\s*=\\s*["']${key}["'][^>]*content\\s*=\\s*["']([^"']*)["']|<meta\\b[^>]*content\\s*=\\s*["']([^"']*)["'][^>]*(?:property|name)\\s*=\\s*["']${key}["']`,
    "i"
  );
  const match = html.match(pattern);
  const raw = match ? (match[1] ?? match[2]) : null;

  return raw ? decodeEntities(raw) || null : null;
}

function gatherMetaFacts(html: string): StrategyFacts | null {
  const title = extractMetaContent(html, "og:title");

  if (!title) {
    return null;
  }

  const priceRaw = extractMetaContent(html, "product:price:amount") ?? extractMetaContent(html, "og:price:amount");
  const currentPrice = parseMoneyAmount(priceRaw);
  const currencyRaw = extractMetaContent(html, "product:price:currency") ?? extractMetaContent(html, "og:price:currency");

  return {
    title,
    sku: null,
    structuredId: null,
    brand: extractMetaContent(html, "product:brand"),
    image: extractMetaContent(html, "og:image"),
    category: extractMetaContent(html, "product:category"),
    availabilityRaw: extractMetaContent(html, "product:availability"),
    currentPrice,
    priceFieldPresentButUnparseable: priceRaw !== null && currentPrice === null,
    currency: currencyRaw,
    referencePrice: null,
  };
}

// -----------------------------------------------------------------------------
// Strategy 4: generic embedded product JSON — task item 5's "common
// embedded product JSON" and item 6's platform-neutral requirement. Only
// well-formed `<script type="application/json">` blocks are parsed via
// JSON.parse (never a regex scan of arbitrary JavaScript for numbers),
// and only when the parsed object has RECOGNIZABLE, generically-named
// keys (title/name + price/sku) — no platform name anywhere.
// -----------------------------------------------------------------------------

const EMBEDDED_JSON_SCRIPT_PATTERN = /<script\b[^>]*\btype\s*=\s*["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi;

function extractEmbeddedJsonBlocks(html: string): string[] {
  const blocks: string[] = [];
  let match: RegExpExecArray | null;

  EMBEDDED_JSON_SCRIPT_PATTERN.lastIndex = 0;

  while ((match = EMBEDDED_JSON_SCRIPT_PATTERN.exec(html)) !== null) {
    blocks.push(match[1]);
  }

  return blocks;
}

function firstString(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = obj[key];

    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }

  return null;
}

function gatherEmbeddedJsonFacts(html: string): StrategyFacts | null {
  for (const block of extractEmbeddedJsonBlocks(html)) {
    let parsed: unknown;

    try {
      parsed = JSON.parse(block);
    } catch {
      continue;
    }

    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      continue;
    }

    const obj = parsed as Record<string, unknown>;
    const title = firstString(obj, ["title", "name", "product_title", "productTitle"]);

    if (!title) {
      continue;
    }

    const priceKey = ["price", "current_price", "currentPrice"].find((key) => key in obj);
    const priceRaw = priceKey ? obj[priceKey] : undefined;
    const currentPrice = parseMoneyAmount(priceRaw);
    const availableRaw = obj.available;

    return {
      title,
      sku: firstString(obj, ["sku", "SKU"]),
      structuredId: null,
      brand: firstString(obj, ["brand", "vendor"]),
      image: firstString(obj, ["image", "image_url", "imageUrl", "featured_image"]),
      category: firstString(obj, ["category", "product_type", "productType"]),
      availabilityRaw:
        firstString(obj, ["availability", "stock_status", "stockStatus"]) ??
        (typeof availableRaw === "boolean" ? (availableRaw ? "InStock" : "OutOfStock") : null),
      currentPrice,
      priceFieldPresentButUnparseable: priceRaw !== undefined && currentPrice === null,
      currency: firstString(obj, ["currency", "price_currency", "priceCurrency"]),
      // SAME object that supplied currentPrice above — never a second,
      // less-scoped source.
      referencePrice: extractGenericReferencePriceFromObject(obj),
    };
  }

  return null;
}

// -----------------------------------------------------------------------------
// Strategy 5: conservative semantic HTML fallback — the last resort.
// -----------------------------------------------------------------------------

function extractH1(html: string): string | null {
  const match = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);

  return match ? decodeEntities(stripTags(match[1])) || null : null;
}

function extractTitleTag(html: string): string | null {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);

  return match ? decodeEntities(stripTags(match[1])) || null : null;
}

function gatherHeuristicFacts(html: string): StrategyFacts | null {
  const title = extractH1(html) ?? stripTitleSuffix(extractTitleTag(html));

  if (!title) {
    return null;
  }

  const priceRaw = extractMicrodataContent(html, "price");
  const currentPrice = parseMoneyAmount(priceRaw);

  return {
    title,
    sku: extractMicrodataContent(html, "sku"),
    structuredId: null,
    brand: null,
    image: null,
    category: null,
    availabilityRaw: extractMicrodataContent(html, "availability"),
    currentPrice,
    priceFieldPresentButUnparseable: priceRaw !== null && currentPrice === null,
    currency: extractMicrodataContent(html, "priceCurrency"),
    referencePrice: null,
  };
}

// -----------------------------------------------------------------------------
// Orchestration
// -----------------------------------------------------------------------------

/**
 * Extracts one product from a fetched HTML page. ALWAYS returns a full
 * result — never throws, never a binary ok/fail split. A page with no
 * product evidence whatsoever still gets a complete result with
 * `confirmation.outcome === "not_product"`; a confirmed product with no
 * observable price gets `price.status !== "observable"` rather than being
 * treated as a failure.
 */
export function extractProductFromHtml(html: string, pageUrl: string, context: ExtractionContext): RetailerProductExtractionResult {
  const reasons: string[] = [];

  const jsonLdProductNodes = findJsonLdProductNodes(html);

  if (jsonLdProductNodes.length > 1) {
    reasons.push(`${jsonLdProductNodes.length} JSON-LD Product nodes found; using the first`);
  }

  const structuredProductType = jsonLdProductNodes.length > 0 || hasMicrodataProductType(html);
  const ogTypeProduct = hasOgTypeProduct(html);
  const pathname = safePathname(pageUrl);
  const strongProductUrl = pathname !== null && classifyPageUrl(pathname).pageType === "product";

  const strategyChain: Array<{ method: ExtractionMethod; facts: StrategyFacts | null }> = [
    { method: "json-ld", facts: gatherJsonLdFacts(jsonLdProductNodes, html) },
    { method: "microdata", facts: gatherMicrodataFacts(html) },
    { method: "meta", facts: gatherMetaFacts(html) },
    { method: "embedded-json", facts: gatherEmbeddedJsonFacts(html) },
    { method: "heuristic", facts: gatherHeuristicFacts(html) },
  ];

  let winningMethod: ExtractionMethod = "heuristic";
  let winning: StrategyFacts | null = null;

  for (const candidate of strategyChain) {
    if (candidate.facts?.title) {
      winningMethod = candidate.method;
      winning = candidate.facts;
      reasons.push(`Metadata sourced from the "${candidate.method}" strategy`);
      break;
    }
  }

  const title = winning?.title ?? "";
  const sku = winning?.sku ?? null;
  const structuredId = winning?.structuredId ?? null;
  const availabilityRaw = winning?.availabilityRaw ?? extractMetaContent(html, "product:availability");
  const availability = normalizeAvailability(availabilityRaw);

  const confirmation = confirmProduct({
    titlePresent: title.length > 0,
    structuredProductType,
    ogTypeProduct,
    strongProductUrl,
    availabilityKnown: availability !== "unknown",
    skuPresent: sku !== null || structuredId !== null,
    imagePresent: (winning?.image ?? null) !== null,
  });

  reasons.push(...confirmation.confirmationEvidence.map((evidence) => `Confirmation: ${evidence}`));

  const canonicalUrl = resolveCanonicalUrl(html, pageUrl, context.hostname);
  // The discovered page URL is already Phase 1/2-safe in practice, but is
  // normalized again here too — defensively, and so the URL-fallback
  // identity below is guaranteed deterministic across equivalent variants
  // (fragment/default-port/casing) even if a caller ever passes one in
  // that wasn't pre-normalized.
  const normalizedPageUrl = normalizeCandidateUrl(pageUrl, pageUrl);
  const fallbackUrl = normalizedPageUrl.ok ? normalizedPageUrl.value.href : pageUrl;
  const productUrl = canonicalUrl ?? fallbackUrl;

  if (canonicalUrl) {
    reasons.push("Used <link rel=canonical> (in-scope)");
  }

  const identity = sku ?? structuredId ?? productUrl;

  reasons.push(sku ? "Identity: retailer SKU" : structuredId ? "Identity: structured productID" : "Identity: normalized canonical URL fallback");

  // Structured evidence (the SAME node/object that supplied currentPrice)
  // is preferred over a page-wide raw-HTML scan — see StrategyFacts.
  // referencePrice's own doc. The raw-HTML fallback still runs when
  // structured data had nothing, so a page relying purely on `<del>`/`<s>`/
  // was-price markup keeps working exactly as before.
  const structuredReferencePrice = winning?.referencePrice ?? null;
  const referencePrice = structuredReferencePrice ?? extractReferencePrice(html);

  if (structuredReferencePrice !== null) {
    reasons.push("Reference price found via structured product data (offer/embedded-JSON original-price field)");
  } else if (referencePrice !== null) {
    reasons.push("Reference price found via <del>/<s>/explicit was-price marker");
  }

  const currency = winning?.currency ?? DEFAULT_CURRENCY;

  const price = assessPriceObservability({
    currentPrice: winning?.currentPrice ?? null,
    priceFieldPresentButUnparseable: winning?.priceFieldPresentButUnparseable ?? false,
    referencePrice,
    currency,
    availability,
  });

  reasons.push(price.priceReason);

  const item: RetailerCatalogItem = {
    externalProductId: identity,
    externalVariantId: null,
    externalMerchantId: context.externalMerchantId,
    title,
    productUrl,
    imageUrl: winning?.image ?? extractMetaContent(html, "og:image"),
    sku,
    availability,
    brand: winning?.brand ?? null,
    category: winning?.category ?? null,
    extractionMethod: winningMethod,
  };

  return { item, confirmation, price, reasons };
}
