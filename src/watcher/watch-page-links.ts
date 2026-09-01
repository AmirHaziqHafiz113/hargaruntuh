/**
 * Extracts candidate PRODUCT links from a watch (deal/sale/clearance)
 * page's already-fetched HTML (task item 3: "parse the page -> identify
 * product links"). Pure — no database, no network.
 *
 * Deliberately reuses the exact same building blocks
 * src/ingestion/adapters/web-crawl/discovery/discover.ts's own (private)
 * `resolveCandidate` composes — extractHrefs, normalizeCandidateUrl,
 * isWithinSourceScope, isLikelyNonPageResource, classifyPageUrl — rather
 * than a second regex/parsing approach. This is genuinely a different
 * step from discovery, though: discovery decides "should this URL be
 * PERSISTED as a discovered_pages candidate" (any in-scope page type);
 * this module answers the narrower "is this specific href worth treating
 * as a DEAL PRODUCT worth fetching right now" (page_type === 'product'
 * only) — the same "only strong product-typed pages" restriction
 * collector.ts's collectProductPageChunk already applies for the exact
 * same reason (never spend fetch budget on a guess).
 */

import { classifyPageUrl } from "@/ingestion/adapters/web-crawl/discovery/classify";
import { extractHrefs } from "@/ingestion/adapters/web-crawl/discovery/html-links";
import { isLikelyNonPageResource, isWithinSourceScope, normalizeCandidateUrl } from "@/ingestion/adapters/web-crawl/discovery/url";

import { MAX_LINKS_SCANNED_PER_WATCH_PAGE } from "./config";

/**
 * Distinct, normalized, `page_type === 'product'` links found on
 * `pageUrl`'s HTML — sorted so the RESULT is deterministic regardless of
 * where each link happened to appear in the markup (fingerprint.ts relies
 * on this: link order must never itself cause a false "changed").
 * Malformed/out-of-scope/non-page/non-product hrefs are silently dropped,
 * never thrown — a deal page routinely also links to its own category
 * pages, the retailer's home page, social icons, and static assets.
 */
export function extractDealPageProductLinks(html: string, pageUrl: string, hostname: string): string[] {
  const hrefs = extractHrefs(html, MAX_LINKS_SCANNED_PER_WATCH_PAGE);
  const links = new Set<string>();

  for (const href of hrefs) {
    const normalized = normalizeCandidateUrl(href, pageUrl);

    if (!normalized.ok) {
      continue;
    }

    if (!isWithinSourceScope(normalized.value.hostname, hostname)) {
      continue;
    }

    if (isLikelyNonPageResource(normalized.value.pathname)) {
      continue;
    }

    if (classifyPageUrl(normalized.value.pathname).pageType !== "product") {
      continue;
    }

    links.add(normalized.value.href);
  }

  return Array.from(links).sort();
}
