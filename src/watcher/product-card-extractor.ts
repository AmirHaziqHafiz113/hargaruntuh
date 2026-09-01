/**
 * Generic deal-page/card extractor (task item 4). From ONE already-fetched
 * deal/sale page, produces normalized, lightweight `WatchProductSignal`
 * records — never a full product-page extraction (that stays
 * inspect-candidate.ts's job, only for the small subset of URLs
 * determine-inspection-targets.ts decides are actually worth it).
 *
 * Conservative, structured-evidence-only sources, in trust order:
 *
 *   1. JSON-LD `Product` nodes (including ones wrapped in an `ItemList`'s
 *      `itemListElement`) — reuses extract.ts's own exported
 *      extractJsonLdBlocks/findJsonLdProductNodes/extractOfferFacts/
 *      normalizeAvailability, the EXACT same strict parsing the single-
 *      product extractor uses, never a second independent price reader.
 *      This is the only source that ever yields currentPrice/availability.
 *   2. Product-classified LINKS (watch-page-links.ts's own
 *      extractDealPageProductLinks, unchanged) for any product URL found
 *      on the page that had NO matching structured-data entry — still
 *      counted (productsSeen, and the "known link" identity story), but
 *      with every price/title field left null: a bare link is never
 *      trustworthy enough to claim a price for (task's own "do not scan
 *      arbitrary numbers from HTML").
 *
 * No DOM parser, no arbitrary-number scanning, no retailer-specific
 * selectors — mirrors extract.ts's/html-links.ts's own established
 * "regex + JSON.parse over the raw HTML string" approach.
 */

import { classifyPageUrl } from "@/ingestion/adapters/web-crawl/discovery/classify";
import { isWithinSourceScope, normalizeCandidateUrl } from "@/ingestion/adapters/web-crawl/discovery/url";
import {
  extractJsonLdBlocks,
  extractOfferFacts,
  findJsonLdProductNodes,
  normalizeAvailability,
} from "@/ingestion/adapters/web-crawl/extract";

import { stripTrackingQueryParams } from "./url-normalize";
import { extractDealPageProductLinks } from "./watch-page-links";
import type { WatchProductSignal } from "./types";

export interface DealPageProductSignals {
  signals: WatchProductSignal[];
  /** Distinct product-classified links found on the page — a structural "does this look like a hub at all" signal, independent of whether any of them had structured price data. */
  productLinkCount: number;
  /** Distinct JSON-LD Product entries found (including ItemList-wrapped ones) — the strongest structural "this is a real product collection" signal. */
  structuredProductCount: number;
}

function hasSchemaType(node: unknown, type: string): boolean {
  if (node === null || typeof node !== "object") {
    return false;
  }

  const value = (node as Record<string, unknown>)["@type"];

  return typeof value === "string" ? value === type : Array.isArray(value) && value.includes(type);
}

/**
 * Watcher-local node collector, deliberately separate from extract.ts's own
 * (single-product-page-oriented) collectJsonLdNodes: this ALSO unwraps
 * `ItemList.itemListElement[]` (each entry either IS a Product, or wraps
 * one under `.item` — both real-world forms) — a shape a single-product
 * page extractor has no reason to understand, so it stays local to the
 * watcher rather than complicating extract.ts's own shared logic.
 */
function collectProductLikeNodes(root: unknown, out: Array<Record<string, unknown>>): void {
  if (Array.isArray(root)) {
    for (const entry of root) {
      collectProductLikeNodes(entry, out);
    }

    return;
  }

  if (root === null || typeof root !== "object") {
    return;
  }

  const node = root as Record<string, unknown>;

  if (Array.isArray(node["@graph"])) {
    collectProductLikeNodes(node["@graph"], out);
  }

  if (hasSchemaType(node, "ItemList") && Array.isArray(node.itemListElement)) {
    for (const element of node.itemListElement) {
      if (element !== null && typeof element === "object" && "item" in (element as Record<string, unknown>)) {
        collectProductLikeNodes((element as Record<string, unknown>).item, out);
      } else {
        collectProductLikeNodes(element, out);
      }
    }
  }

  if (hasSchemaType(node, "Product")) {
    out.push(node);
  }
}

function findAllProductLikeNodes(html: string): Array<Record<string, unknown>> {
  const nodes: Array<Record<string, unknown>> = [];

  for (const block of extractJsonLdBlocks(html)) {
    try {
      collectProductLikeNodes(JSON.parse(block), nodes);
    } catch {
      // Malformed block — skip it, never fail the whole extraction.
    }
  }

  // findJsonLdProductNodes already independently finds bare (non-ItemList,
  // non-@graph-nested-under-ItemList) Product blocks — reused verbatim so
  // the common "one Product JSON-LD block per card" pattern goes through
  // the SAME code path extract.ts's own single-product strategy trusts,
  // rather than being re-derived here. Deduplication happens naturally
  // below (by resolved URL), so a node found by both paths is harmless.
  return [...nodes, ...findJsonLdProductNodes(html)];
}

function offerUrl(offersRaw: unknown): string | null {
  const candidates = Array.isArray(offersRaw) ? offersRaw : [offersRaw];

  for (const candidate of candidates) {
    if (candidate !== null && typeof candidate === "object") {
      const url = (candidate as Record<string, unknown>).url;

      if (typeof url === "string" && url.trim().length > 0) {
        return url;
      }
    }
  }

  return null;
}

function resolveNodeUrl(node: Record<string, unknown>, pageUrl: string, hostname: string): string | null {
  const rawUrl =
    (typeof node.url === "string" && node.url.trim().length > 0 && node.url) ||
    (typeof node["@id"] === "string" && /^https?:\/\//i.test(node["@id"] as string) && node["@id"]) ||
    offerUrl(node.offers) ||
    null;

  if (!rawUrl) {
    return null;
  }

  const normalized = normalizeCandidateUrl(rawUrl, pageUrl);

  if (!normalized.ok || !isWithinSourceScope(normalized.value.hostname, hostname)) {
    return null;
  }

  return stripTrackingQueryParams(normalized.value.href);
}

function signalFromJsonLdNode(node: Record<string, unknown>, pageUrl: string, hostname: string): WatchProductSignal | null {
  const url = resolveNodeUrl(node, pageUrl, hostname);

  if (!url) {
    return null;
  }

  const offer = extractOfferFacts(node.offers);
  const title = typeof node.name === "string" && node.name.trim().length > 0 ? node.name.trim() : null;

  return {
    url,
    title,
    currentPrice: offer.price,
    // JSON-LD alone rarely carries a reliable, structurally-distinct "was"
    // price on a listing page (unlike a single product page's <del>/<s>
    // markup, which is a per-page, not per-card, signal) — left null
    // rather than guessed. See types.ts's own doc: referencePrice is
    // optional discovery evidence, never required for change detection.
    referencePrice: null,
    availability: normalizeAvailability(offer.availability),
  };
}

/**
 * Extracts every product-card signal from one already-fetched deal page.
 * Never throws — a malformed JSON-LD block or an out-of-scope/malformed
 * URL is simply skipped, same "degrade, never fail the whole page" posture
 * as every other extraction step in this codebase.
 */
export function extractDealPageProductSignals(html: string, pageUrl: string, hostname: string): DealPageProductSignals {
  const bySignalUrl = new Map<string, WatchProductSignal>();

  for (const node of findAllProductLikeNodes(html)) {
    const signal = signalFromJsonLdNode(node, pageUrl, hostname);

    if (signal && !bySignalUrl.has(signal.url)) {
      bySignalUrl.set(signal.url, signal);
    }
  }

  const structuredProductCount = bySignalUrl.size;

  // extractDealPageProductLinks already dedupes/sorts internally.
  const productLinks = extractDealPageProductLinks(html, pageUrl, hostname).map((link) => stripTrackingQueryParams(link));
  const distinctProductLinks = new Set(productLinks);

  for (const link of distinctProductLinks) {
    if (bySignalUrl.has(link)) {
      continue;
    }

    // A bare link with no structured data — still worth counting as
    // "seen" (productsSeen), but never assigned a price: task's own "do
    // not scan arbitrary numbers from HTML" applies here. classifyPageUrl
    // is re-checked defensively (extractDealPageProductLinks already
    // filters to page_type === 'product'; this guards against the
    // tracking-param strip having changed the path, which it never does).
    if (classifyPageUrl(new URL(link).pathname).pageType !== "product") {
      continue;
    }

    bySignalUrl.set(link, { url: link, title: null, currentPrice: null, referencePrice: null, availability: null });
  }

  return {
    signals: Array.from(bySignalUrl.values()).sort((a, b) => a.url.localeCompare(b.url)),
    // "multiple product-like links" (task item 2) is measured by the RAW
    // link count found on the page, independent of how many also happened
    // to carry structured data — a page can look like a real hub purely
    // from its link structure even with zero JSON-LD.
    productLinkCount: distinctProductLinks.size,
    structuredProductCount,
  };
}
