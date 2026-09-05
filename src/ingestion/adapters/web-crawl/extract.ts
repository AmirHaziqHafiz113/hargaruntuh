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
import type {
  AvailabilityStatus,
  CurrentPriceEvidence,
  ExtractionMethod,
  PriceExtractionSignals,
  ReferencePriceEvidence,
  RetailerCatalogItem,
  RetailerProductExtractionResult,
} from "./types";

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

/**
 * Resolves a possibly relative or protocol-relative image URL against the
 * page it was found on (production-diagnosis follow-up — post-filter
 * visibility gap traced all the way to ingestion): `og:image`/JSON-LD
 * `image` are frequently emitted as a root-relative (`/wp-content/...`) or
 * protocol-relative (`//cdn.example.com/...`) path rather than a full
 * absolute URL — a normal, common real-world HTML pattern (WordPress/
 * WooCommerce templates in particular), never a sign of a broken adapter.
 * validateListing()'s own `optionalUrl` (src/ingestion/validation.ts)
 * requires every SUPPLIED imageUrl to already be a well-formed absolute
 * http(s) URL and rejects the ENTIRE listing otherwise — reasonable for a
 * marketplace adapter (a malformed URL there really does mean the adapter
 * is wrong), but not for arbitrary retailer HTML, where this would cause
 * genuinely-valid product-price evidence to be discarded over a cosmetic
 * image path. Deliberately narrow: only resolves image URLs to their
 * absolute form (same `new URL(href, base)` mechanism normalizeCandidateUrl
 * already uses for productUrl) — never widens what counts as valid, never
 * touches identity/price validation, and applies NO in-scope/hostname
 * restriction (unlike resolveCanonicalUrl above): images are routinely
 * served from a different CDN subdomain than the product page itself, and
 * this pipeline never fetches/crawls an image URL, only stores it. Returns
 * null (dropped, never a validation failure) for anything that still isn't
 * a real http(s) URL once resolved.
 */
function resolveImageUrl(raw: string | null, pageUrl: string): string | null {
  if (raw === null) {
    return null;
  }

  try {
    const resolved = new URL(raw, pageUrl);

    return resolved.protocol === "http:" || resolved.protocol === "https:" ? resolved.href : null;
  } catch {
    return null;
  }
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
 * Cap on how much of the HTML the LAST-RESORT fallback scans (raw
 * `<del>`/`<s>`/class reference-price regex, generic `data-price-*`
 * platform regex) examine — NEVER applied to JSON-LD/microdata/meta/
 * embedded-JSON extraction, which must see the WHOLE document since
 * structured data can legitimately appear anywhere in it ("do not truncate
 * blindly before important structured metadata"). These two fallbacks
 * exist purely to catch a VISIBLE price block near the top of a real
 * product page's own markup when no structured signal answered it at all —
 * a genuine product's own price block is overwhelmingly rendered near the
 * top of the page body in practice (above the fold, before reviews/related-
 * product/footer markup), so bounding the search space here trades a small
 * amount of theoretical recall for a large, guaranteed reduction in
 * worst-case regex cost on a 500-700KB+ document that has NONE of this
 * markup at all (the common case, and the expensive one: a regex with no
 * match anywhere still has to scan the entire string to conclude that).
 */
const MAX_FALLBACK_SCAN_LENGTH = 200_000;

function boundedForFallbackScan(html: string): string {
  return html.length > MAX_FALLBACK_SCAN_LENGTH ? html.slice(0, MAX_FALLBACK_SCAN_LENGTH) : html;
}

/**
 * Raw-HTML `<del>`/`<s>`/whitelisted-class scan — the LAST-resort fallback,
 * tried only when the structured strategy above (extractStructuredReferencePrice)
 * found nothing on the SAME node/object that supplied currentPrice. Scans a
 * bounded prefix of the page (MAX_FALLBACK_SCAN_LENGTH), so it is inherently
 * less product-scoped than the structured path; still conservative (same
 * whitelist as before). Returns whether a match was found at all
 * (`blockMatched`) separately from whether it parsed to a real amount, so
 * callers can distinguish "no such markup" from "markup present but not a
 * real price" for diagnostics (Step 0 follow-up Part 16).
 */
function extractReferencePrice(html: string): { price: number | null; blockMatched: boolean } {
  const bounded = boundedForFallbackScan(html);

  for (const pattern of REFERENCE_PRICE_PATTERNS) {
    const match = bounded.match(pattern);
    const captured = match ? match[match.length - 1] : null;

    if (captured) {
      const price = parseMoneyAmount(stripTags(captured));

      if (price !== null) {
        return { price, blockMatched: true };
      }
    }
  }

  return { price: null, blockMatched: false };
}

// -----------------------------------------------------------------------------
// Structured priceSpecification — the confirmed real-world pattern:
// production evidence (WooCommerce/Yoast SEO Product schema) shows an
// Offer can carry NO top-level `price` field at all, encoding BOTH the
// current selling price AND the list/original price as separate
// `UnitPriceSpecification` entries under `priceSpecification`, with
// `priceType` distinguishing them:
//
//   { "price": "3199.00" }                                            <- current (no priceType)
//   { "price": "4999.00", "priceType": "https://schema.org/ListPrice" } <- reference
//
// This is a standard schema.org mechanism (PriceTypeEnumeration), not a
// Senheng-specific shape — reused generically for any platform emitting it.
// -----------------------------------------------------------------------------

const LIST_PRICE_TYPE_PATTERN = /ListPrice|RegularPrice|StrikethroughPrice|MSRP|MinimumAdvertisedPrice/i;

/** True when a priceSpecification entry's own `priceType` marks it as a list/regular/original price — never the actual current selling price. Entries with no priceType at all (the common real-world case for the CURRENT price) are NOT list prices. */
function isListPriceSpecificationType(priceType: unknown): boolean {
  return typeof priceType === "string" && LIST_PRICE_TYPE_PATTERN.test(priceType);
}

interface SpecificationPrice {
  price: number;
  currency: string | null;
  /** Raw, un-normalized `priceType` string (e.g. `"https://schema.org/ListPrice"`) — kept for evidence classification (classifyReferenceSpecificationType), never re-derived from the matched price alone. */
  priceType: string | null;
}

/**
 * Scans a priceSpecification (single object or array — same tolerance as
 * every other offers-shaped field in this file) for the FIRST entry whose
 * `priceType` classification matches `wantListPrice`. Used for BOTH current
 * price (wantListPrice=false) and reference price (wantListPrice=true) from
 * the SAME parsed array — one pass, not two separate scans (Step 0
 * follow-up Part 10).
 */
function findSpecificationPrice(specRaw: unknown, wantListPrice: boolean): SpecificationPrice | null {
  const entries = Array.isArray(specRaw) ? specRaw : [specRaw];

  for (const entry of entries) {
    if (entry === null || typeof entry !== "object") {
      continue;
    }

    const spec = entry as Record<string, unknown>;

    if (isListPriceSpecificationType(spec.priceType) !== wantListPrice) {
      continue;
    }

    const parsed = parseMoneyAmount(spec.price);

    if (parsed !== null) {
      return {
        price: parsed,
        currency: typeof spec.priceCurrency === "string" ? spec.priceCurrency.trim().toUpperCase() : null,
        priceType: typeof spec.priceType === "string" ? spec.priceType : null,
      };
    }
  }

  return null;
}

/**
 * Classifies a `priceSpecification` entry's raw `priceType` string into the
 * provider-neutral ReferencePriceEvidence vocabulary (types.ts) — ListPrice
 * checked first since it's the confirmed real-world production shape
 * (Senheng), then RegularPrice, then MSRP/MinimumAdvertisedPrice.
 * StrikethroughPrice and an untyped-but-matched specification (both only
 * reachable via LIST_PRICE_TYPE_PATTERN already having matched at the call
 * site) fall back to SCHEMA_ORG_LIST_PRICE as the generic structured-
 * reference bucket — still a genuine schema.org priceType flag, never raw
 * HTML markup.
 */
function classifyReferenceSpecificationType(priceType: string | null): ReferencePriceEvidence {
  if (typeof priceType === "string") {
    if (/ListPrice/i.test(priceType)) {
      return "SCHEMA_ORG_LIST_PRICE";
    }

    if (/RegularPrice/i.test(priceType)) {
      return "SCHEMA_ORG_REGULAR_PRICE";
    }

    if (/MSRP|MinimumAdvertisedPrice/i.test(priceType)) {
      return "SCHEMA_ORG_MSRP";
    }
  }

  return "SCHEMA_ORG_LIST_PRICE";
}

// -----------------------------------------------------------------------------
// Generic Magento/platform-style price markup — `data-price-type`/
// `data-price-amount` attribute pairs on the SAME element (Magento's own
// `price-wrapper`/`price-box` rendering, and lookalikes on other
// platforms). LAST-RESORT fallback, bounded the same way as
// extractReferencePrice, and only ever consulted when structured
// (JSON-LD/embedded-JSON) extraction found nothing at all.
// -----------------------------------------------------------------------------

function extractDataPriceAttribute(bounded: string, priceType: "finalPrice" | "oldPrice"): number | null {
  // data-price-type and data-price-amount can appear in either attribute
  // order on the same tag — two patterns, not one fragile any-order regex.
  const patterns = [
    new RegExp(`<[^>]*\\bdata-price-type\\s*=\\s*["']${priceType}["'][^>]*\\bdata-price-amount\\s*=\\s*["']([^"']+)["']`, "i"),
    new RegExp(`<[^>]*\\bdata-price-amount\\s*=\\s*["']([^"']+)["'][^>]*\\bdata-price-type\\s*=\\s*["']${priceType}["']`, "i"),
  ];

  for (const pattern of patterns) {
    const match = bounded.match(pattern);

    if (match) {
      const parsed = parseMoneyAmount(match[1]);

      if (parsed !== null) {
        return parsed;
      }
    }
  }

  return null;
}

interface PlatformPrices {
  currentPrice: number | null;
  referencePrice: number | null;
  /** True when ANY data-price-type/data-price-amount markup matched, even if a specific price didn't parse — for diagnostics. */
  matched: boolean;
}

/** Only worth calling when structured extraction found no current price at all — see this file's own CPU-hardening doc. */
function extractPlatformPrices(html: string): PlatformPrices {
  const bounded = boundedForFallbackScan(html);
  const currentPrice = extractDataPriceAttribute(bounded, "finalPrice");
  const referencePrice = extractDataPriceAttribute(bounded, "oldPrice");

  return { currentPrice, referencePrice, matched: currentPrice !== null || referencePrice !== null };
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
  "oldPrice",
  "old_price",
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
  /** Provenance for `currentPrice` — see types.ts's CurrentPriceEvidence doc. Null exactly when currentPrice is null. */
  currentPriceEvidence: CurrentPriceEvidence | null;
  /** Provenance for `referencePrice` — see types.ts's ReferencePriceEvidence doc. Null exactly when referencePrice is null. */
  referencePriceEvidence: ReferencePriceEvidence | null;
}

// -----------------------------------------------------------------------------
// Strategy 1: JSON-LD Product
// -----------------------------------------------------------------------------

/**
 * Product-detail CPU-runaway follow-up (production: periodic-recheck-
 * triggered detail fetches of a product page whose retailer added a large
 * sitewide promotional campaign — e.g. Senheng's "S-Coin cashback" banners —
 * exceeded Worker CPU AFTER the hub-page check itself had already completed
 * cleanly). This module deliberately never truncates the DOCUMENT for
 * JSON-LD/embedded-JSON scanning (see MAX_FALLBACK_SCAN_LENGTH's own doc:
 * structured data can legitimately appear anywhere in the page) — but the
 * REGEX ITSELF must still be bounded, the same way the watch-page hub
 * anchor scan (card-local-facts.ts) was bounded: an unbounded lazy
 * `[\s\S]*?` capture can scan arbitrarily far into the remaining document
 * whenever a nearby `</script>` is missing/distant (a malformed or
 * unusually large injected script), and an unbounded loop can keep
 * re-attempting for every such occurrence. MAX_SCRIPT_BLOCK_CHARS bounds
 * how far a single match may scan looking for its own closing tag;
 * MAX_SCRIPT_BLOCKS_SCANNED bounds the total number of blocks one page
 * fetch will ever collect — both comfortably above any legitimate real
 * product page's own JSON-LD/embedded-JSON usage (a handful of blocks,
 * typically well under a few hundred KB each).
 */
const MAX_SCRIPT_BLOCK_CHARS = 500_000;
const MAX_SCRIPT_BLOCKS_SCANNED = 50;

const JSON_LD_SCRIPT_PATTERN = new RegExp(
  `<script\\b[^>]*\\btype\\s*=\\s*["']application\\/ld\\+json["'][^>]*>([\\s\\S]{0,${MAX_SCRIPT_BLOCK_CHARS}}?)<\\/script>`,
  "gi"
);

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
  let attempts = 0;

  JSON_LD_SCRIPT_PATTERN.lastIndex = 0;

  while (attempts < MAX_SCRIPT_BLOCKS_SCANNED && (match = JSON_LD_SCRIPT_PATTERN.exec(html)) !== null) {
    attempts += 1;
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
  /**
   * Structured "was/list" price found on the SAME offer via
   * `priceSpecification` (schema.org `UnitPriceSpecification` +
   * `priceType`) — confirmed real-world pattern (production evidence: a
   * WooCommerce/Yoast SEO Product schema with NO top-level `Offer.price` at
   * all, only two `priceSpecification` entries, current then
   * `priceType: "...ListPrice"`). Null when no such specification entry
   * existed.
   */
  referencePrice: number | null;
  /** "field" when `price` came from the offer's own top-level `price`; "specification" when it fell back to a non-list-typed `priceSpecification` entry; null when no current price was found on this offer at all. */
  priceSource: "field" | "specification" | null;
  /** Raw `priceType` string of the `priceSpecification` entry that supplied `referencePrice` — null when referencePrice is null or came from something other than a typed specification. Classify with classifyReferenceSpecificationType. */
  referencePriceType: string | null;
}

/**
 * Supports both a single Offer object and an offers array. Gathers the
 * BEST available fact for each field independently across every offer —
 * an out-of-stock offer with no parseable price no longer causes its
 * availability to be lost just because a later offer (if any) supplied a
 * price. When multiple offers have a parseable price, the first one wins
 * (a conservative, documented policy, not an attempt to guess "best" or
 * "in stock").
 *
 * `price` prefers the top-level `Offer.price` field; when that is ABSENT
 * (not merely unparseable — see production evidence above), it falls back
 * to `priceSpecification`'s own non-list-typed entry — this is what fixes
 * production's `currentPrice=null` on every inspected Senheng product: the
 * Offer had `priceSpecification` but never a top-level `price` field at
 * all, so the old code (which only ever read `offer.price`) always found
 * nothing.
 *
 * Exported for reuse by src/watcher/product-card-extractor.ts — the SAME
 * strict, single-vs-array-tolerant Offer price/availability parsing this
 * file's own single-product JSON-LD strategy uses, never a second,
 * independently-written price reader (task item 4's own "reuse existing
 * strict price parsing" instruction). That module's own hub-page card
 * extraction inherits this fix automatically.
 */
export function extractOfferFacts(offersRaw: unknown): OfferFacts {
  const candidates = Array.isArray(offersRaw) ? offersRaw : [offersRaw];

  let price: number | null = null;
  let priceCurrency: string | null = null;
  let availability: string | null = null;
  let priceFieldPresent = false;
  let referencePrice: number | null = null;
  let priceSource: "field" | "specification" | null = null;
  let referencePriceType: string | null = null;

  for (const candidate of candidates) {
    if (candidate === null || typeof candidate !== "object") {
      continue;
    }

    const offer = candidate as Record<string, unknown>;
    const hasPriceField = Object.prototype.hasOwnProperty.call(offer, "price");
    const hasSpecificationField = "priceSpecification" in offer;

    if (hasPriceField || hasSpecificationField) {
      priceFieldPresent = true;
    }

    if (price === null) {
      const parsed = parseMoneyAmount(offer.price);

      if (parsed !== null) {
        price = parsed;
        priceCurrency = typeof offer.priceCurrency === "string" ? offer.priceCurrency.trim().toUpperCase() : null;
        priceSource = "field";
      } else if (hasSpecificationField) {
        const spec = findSpecificationPrice(offer.priceSpecification, false);

        if (spec !== null) {
          price = spec.price;
          priceCurrency = spec.currency ?? priceCurrency;
          priceSource = "specification";
        }
      }
    }

    if (referencePrice === null && hasSpecificationField) {
      const spec = findSpecificationPrice(offer.priceSpecification, true);

      if (spec !== null) {
        referencePrice = spec.price;
        referencePriceType = spec.priceType;
      }
    }

    if (availability === null && typeof offer.availability === "string") {
      availability = offer.availability;
    }
  }

  return { price, priceCurrency, availability, priceFieldPresent, referencePrice, priceSource, referencePriceType };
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

/**
 * Accepts the offer facts ALREADY computed by the orchestration
 * (extractProductFromHtml precomputes `extractOfferFacts(nodes[0].offers)`
 * once, for both this strategy and price-extraction diagnostics — Step 0
 * follow-up Part 10's "one-pass extraction", never a second, duplicate
 * `extractOfferFacts` call for the same node).
 */
function gatherJsonLdFacts(nodes: Array<Record<string, unknown>>, offer: OfferFacts, html: string): StrategyFacts | null {
  if (nodes.length === 0) {
    return null;
  }

  const node = nodes[0];
  const sku = typeof node.sku === "string" && node.sku.trim().length > 0 ? node.sku.trim() : null;
  // Precedence: the offer's own priceSpecification (explicit schema.org
  // priceType, the confirmed real-world signal) first, then a generic
  // named field on the offer, then the same generic field restated at the
  // product-node level (some feeds put list/original price there instead)
  // — all three read the SAME node this strategy already trusts for
  // title/price, never a page-wide scan.
  const referencePrice = offer.referencePrice ?? extractOfferReferencePrice(node.offers) ?? extractGenericReferencePriceFromObject(node);
  // The specification-typed value (offer.referencePrice) is the only one
  // that carries real schema.org priceType semantics — the other two
  // fallbacks read a generic, conventionally-named field instead (still
  // structured JSON-LD data, but not a typed schema.org specification).
  const referencePriceEvidence: ReferencePriceEvidence | null =
    referencePrice === null
      ? null
      : offer.referencePrice === referencePrice
        ? classifyReferenceSpecificationType(offer.referencePriceType)
        : "EMBEDDED_OLD_PRICE";
  const currentPriceEvidence: CurrentPriceEvidence | null =
    offer.price === null ? null : offer.priceSource === "specification" ? "SCHEMA_ORG_PRICE_SPECIFICATION" : "SCHEMA_ORG_PRICE";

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
    currentPriceEvidence,
    referencePriceEvidence,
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
    currentPriceEvidence: currentPrice !== null ? "SCHEMA_ORG_PRICE" : null,
    referencePriceEvidence: null,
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
    currentPriceEvidence: currentPrice !== null ? "META_PRICE" : null,
    referencePriceEvidence: null,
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

/** Product-detail CPU-runaway follow-up — see JSON_LD_SCRIPT_PATTERN's own doc; the SAME bounded-capture/bounded-attempt-count fix applied here. */
const EMBEDDED_JSON_SCRIPT_PATTERN = new RegExp(
  `<script\\b[^>]*\\btype\\s*=\\s*["']application\\/json["'][^>]*>([\\s\\S]{0,${MAX_SCRIPT_BLOCK_CHARS}}?)<\\/script>`,
  "gi"
);

function extractEmbeddedJsonBlocks(html: string): string[] {
  const blocks: string[] = [];
  let match: RegExpExecArray | null;
  let attempts = 0;

  EMBEDDED_JSON_SCRIPT_PATTERN.lastIndex = 0;

  while (attempts < MAX_SCRIPT_BLOCKS_SCANNED && (match = EMBEDDED_JSON_SCRIPT_PATTERN.exec(html)) !== null) {
    attempts += 1;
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

    // Generic current-selling-price field names (Step 0 follow-up Part 5)
    // — every retail platform's own name for "the price the customer
    // actually pays right now", never an installment/monthly amount (those
    // use their own distinct field names, e.g. "monthlyInstallment",
    // never any of these).
    const priceKey = [
      "price",
      "current_price",
      "currentPrice",
      "salePrice",
      "sale_price",
      "finalPrice",
      "final_price",
      "sellingPrice",
      "selling_price",
    ].find((key) => key in obj);
    const priceRaw = priceKey ? obj[priceKey] : undefined;
    const currentPrice = parseMoneyAmount(priceRaw);
    const availableRaw = obj.available;
    // SAME object that supplied currentPrice above — never a second, less-scoped source.
    const referencePrice = extractGenericReferencePriceFromObject(obj);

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
      referencePrice,
      currentPriceEvidence: currentPrice !== null ? "EMBEDDED_PRODUCT_JSON" : null,
      referencePriceEvidence: referencePrice !== null ? "EMBEDDED_OLD_PRICE" : null,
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
    currentPriceEvidence: currentPrice !== null ? "HTML_PRODUCT_PRICE" : null,
    referencePriceEvidence: null,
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
  const firstJsonLdNode: Record<string, unknown> | undefined = jsonLdProductNodes[0];
  const jsonLdOfferFound = firstJsonLdNode !== undefined && "offers" in firstJsonLdNode && firstJsonLdNode.offers != null;
  // Computed ONCE regardless of which strategy ultimately wins the title —
  // reused both by the json-ld strategy itself and by the price-extraction
  // diagnostics below (Step 0 follow-up Part 10: never a second, duplicate
  // extractOfferFacts call for the same node).
  const jsonLdOfferFacts = firstJsonLdNode !== undefined ? extractOfferFacts(firstJsonLdNode.offers) : null;

  if (jsonLdProductNodes.length > 1) {
    reasons.push(`${jsonLdProductNodes.length} JSON-LD Product nodes found; using the first`);
  }

  const structuredProductType = jsonLdProductNodes.length > 0 || hasMicrodataProductType(html);
  const ogTypeProduct = hasOgTypeProduct(html);
  const pathname = safePathname(pageUrl);
  const strongProductUrl = pathname !== null && classifyPageUrl(pathname).pageType === "product";

  // LAZY strategy chain (Step 0 follow-up Part 9/10's own CPU-hardening
  // requirement): each `gather` is only actually INVOKED if every
  // higher-priority strategy before it failed to supply a title — the
  // previous implementation built this as an array literal, which JS
  // evaluates EAGERLY (every gather function ran on every extraction call,
  // regardless of which one "won"), a real, previously undocumented cost
  // on a 500-700KB+ document (5 full strategy passes instead of 1 in the
  // common case where json-ld already has a title).
  const strategyChain: Array<{ method: ExtractionMethod; gather: () => StrategyFacts | null }> = [
    { method: "json-ld", gather: () => (jsonLdOfferFacts ? gatherJsonLdFacts(jsonLdProductNodes, jsonLdOfferFacts, html) : null) },
    { method: "microdata", gather: () => gatherMicrodataFacts(html) },
    { method: "meta", gather: () => gatherMetaFacts(html) },
    { method: "embedded-json", gather: () => gatherEmbeddedJsonFacts(html) },
    { method: "heuristic", gather: () => gatherHeuristicFacts(html) },
  ];

  let winningMethod: ExtractionMethod = "heuristic";
  let winning: StrategyFacts | null = null;
  // Records which strategies were ACTUALLY invoked (lazy — see above) and
  // what each returned, purely for price-extraction diagnostics below; a
  // strategy below the winning one is simply absent from this map, never
  // computed just to fill it in.
  const attemptedFacts: Partial<Record<ExtractionMethod, StrategyFacts | null>> = {};

  for (const candidate of strategyChain) {
    const facts = candidate.gather();

    attemptedFacts[candidate.method] = facts;

    if (facts?.title) {
      winningMethod = candidate.method;
      winning = facts;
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
  // is preferred over the generic platform-markup scan, which is in turn
  // preferred over a page-wide raw-HTML scan — each fallback strictly
  // LESS product-scoped than the one before it. Fallbacks are only ever
  // attempted (bounded — see MAX_FALLBACK_SCAN_LENGTH) when structured
  // extraction left a genuine gap, never unconditionally (Step 0 follow-up
  // Part 9/10's own CPU-hardening requirement).
  const structuredCurrentPrice = winning?.currentPrice ?? null;
  const structuredReferencePrice = winning?.referencePrice ?? null;
  const needsFallback = structuredCurrentPrice === null || structuredReferencePrice === null;
  const platformPrices = needsFallback ? extractPlatformPrices(html) : { currentPrice: null, referencePrice: null, matched: false };
  const htmlReference =
    structuredReferencePrice === null && platformPrices.referencePrice === null
      ? extractReferencePrice(html)
      : { price: null, blockMatched: false };

  const currentPrice = structuredCurrentPrice ?? platformPrices.currentPrice;
  const referencePrice = structuredReferencePrice ?? platformPrices.referencePrice ?? htmlReference.price;

  // Provenance mirrors the SAME precedence chain above exactly — never
  // re-derived independently (Step 1 Part 3/4: preserve which mechanism
  // actually supplied the winning value, all the way to the AI verifier).
  const currentPriceEvidence: CurrentPriceEvidence | null =
    structuredCurrentPrice !== null ? (winning?.currentPriceEvidence ?? null) : platformPrices.currentPrice !== null ? "PLATFORM_FINAL_PRICE" : null;
  const referencePriceEvidence: ReferencePriceEvidence | null =
    structuredReferencePrice !== null
      ? (winning?.referencePriceEvidence ?? null)
      : platformPrices.referencePrice !== null
        ? "PLATFORM_OLD_PRICE"
        : htmlReference.price !== null
          ? "HTML_STRIKETHROUGH_PRICE"
          : null;

  if (structuredCurrentPrice === null && platformPrices.currentPrice !== null) {
    reasons.push("Current price found via generic platform price markup (data-price-type=finalPrice)");
  }

  if (structuredReferencePrice !== null) {
    reasons.push("Reference price found via structured product data (offer/embedded-JSON original-price field)");
  } else if (platformPrices.referencePrice !== null) {
    reasons.push("Reference price found via generic platform price markup (data-price-type=oldPrice)");
  } else if (referencePrice !== null) {
    reasons.push("Reference price found via <del>/<s>/explicit was-price marker");
  }

  const currency = winning?.currency ?? DEFAULT_CURRENCY;

  const price = assessPriceObservability({
    currentPrice,
    priceFieldPresentButUnparseable: currentPrice === null && (winning?.priceFieldPresentButUnparseable ?? false),
    referencePrice,
    currency,
    availability,
    currentPriceEvidence,
    referencePriceEvidence,
  });

  reasons.push(price.priceReason);

  const priceSignals: PriceExtractionSignals = {
    jsonLdProductFound: jsonLdProductNodes.length > 0,
    jsonLdOfferFound,
    offerPriceFound: jsonLdOfferFacts !== null && (jsonLdOfferFacts.price !== null || jsonLdOfferFacts.referencePrice !== null),
    metaPriceFound: (attemptedFacts.meta?.currentPrice ?? null) !== null,
    platformPriceFound: platformPrices.matched,
    htmlPriceBlockFound: htmlReference.blockMatched,
  };

  const item: RetailerCatalogItem = {
    externalProductId: identity,
    externalVariantId: null,
    externalMerchantId: context.externalMerchantId,
    title,
    productUrl,
    imageUrl: resolveImageUrl(winning?.image ?? extractMetaContent(html, "og:image"), productUrl),
    sku,
    availability,
    brand: winning?.brand ?? null,
    category: winning?.category ?? null,
    extractionMethod: winningMethod,
  };

  return { item, confirmation, price, reasons, priceSignals };
}
