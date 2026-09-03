/**
 * Fetch + extract + confirm + price + normalize + validate for ONE
 * candidate product URL (task item 4: "Product Delta"). Server-only.
 *
 * Deliberately reuses the exact SAME building blocks
 * src/ingestion/adapters/web-crawl/collector.ts's own (private)
 * `collectOnePage` composes — safeFetchText, extractProductFromHtml,
 * normalizeRetailerCatalogItem, validateListing — never a second scraper
 * (task's own explicit "do not create another scraper"). The one
 * difference from collectOnePage: it takes a bare URL rather than a
 * pre-existing `discovered_pages` row, since check-deal-watch-page.ts
 * already registers a watch-discovered link into `discovered_pages`
 * BEFORE this function is ever called for it — this function does not
 * need that row's id for anything.
 */

import "server-only";

import { extractProductFromHtml } from "@/ingestion/adapters/web-crawl/extract";
import { DEFAULT_DISCOVERY_LIMITS } from "@/ingestion/adapters/web-crawl/discovery/config";
import { safeFetchText, type FetchBudget } from "@/ingestion/adapters/web-crawl/discovery/fetch";
import { normalizeRetailerCatalogItem } from "@/ingestion/adapters/web-crawl/normalize";
import { validateListing } from "@/ingestion/validation";

import type { DealWatchRetailerContext, WatchProductCandidate } from "./types";

/**
 * Returns `null` when the page could not be fetched at all, or when
 * extraction found no meaningful product evidence (`confirmation.outcome
 * === "not_product"`) — never a thrown error. A confirmed/probable
 * product with NO observable price still returns a candidate (with
 * `currentPrice`/`referencePrice`/`listing` all null) — deal-filter.ts is
 * what actually decides whether a candidate is worth pursuing further,
 * this function's only job is honest extraction.
 */
export async function inspectCandidateProductPage(
  url: string,
  context: DealWatchRetailerContext,
  provenanceWatchUrl: string
): Promise<WatchProductCandidate | null> {
  const budget: FetchBudget = { remaining: 1 };

  const fetchResult = await safeFetchText({
    url,
    scopeHostname: context.hostname,
    acceptedContentTypes: ["text/html", "application/xhtml+xml"],
    budget,
    timeoutMs: DEFAULT_DISCOVERY_LIMITS.requestTimeoutMs,
    maxRedirects: DEFAULT_DISCOVERY_LIMITS.maxRedirects,
    maxResponseBytes: DEFAULT_DISCOVERY_LIMITS.maxResponseBytes,
  });

  if (!fetchResult.ok) {
    return null;
  }

  const { item, confirmation, price, priceSignals } = extractProductFromHtml(fetchResult.text, url, {
    hostname: context.hostname,
    externalMerchantId: context.externalMerchantId,
  });

  if (confirmation.outcome === "not_product") {
    return null;
  }

  let listing = null;

  if (price.priceObservable) {
    const normalized = normalizeRetailerCatalogItem(item, price, {
      marketplaceSlug: context.marketplaceSlug,
      merchantName: context.merchantName,
    });

    if (normalized) {
      const validated = validateListing(normalized);

      if (validated.ok) {
        listing = validated.value;
      }
    }
  }

  return {
    externalProductId: item.externalProductId,
    title: item.title,
    productUrl: item.productUrl,
    currentPrice: price.currentPrice,
    referencePrice: price.referencePrice,
    currency: price.currency,
    availability: item.availability,
    imageUrl: item.imageUrl,
    brand: item.brand,
    provenanceWatchUrl,
    listing,
    priceSignals,
    currentPriceEvidence: price.currentPriceEvidence,
    referencePriceEvidence: price.referencePriceEvidence,
  };
}
