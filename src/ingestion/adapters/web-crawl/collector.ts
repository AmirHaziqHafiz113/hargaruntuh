/**
 * The product collector (task item 14's "collector/provider"). Selects
 * eligible `discovered_pages` rows (selectCandidatePages, below — hardened
 * after a real Senheng Malaysia test run, see classify.ts's own doc for
 * the root cause), fetches each one's HTML through discovery/fetch.ts's
 * SAME safe-fetch helper discovery itself uses, extracts + normalizes +
 * validates + content-confirms (confirm.ts), and returns a PREVIEW result
 * only.
 *
 * Every item reports BOTH discovery's own URL-only classification and the
 * content-based confirmation outcome side by side — never one silently
 * replacing the other, and `discovered_pages` is never written back to
 * from here (task item 7).
 *
 * NEVER writes to products/listings/price_history/deals/social_posts —
 * this file does not import src/ingestion/repository.ts, src/deals/*, or
 * src/social/* at all, which is what actually guarantees that, not just a
 * convention. `runIngestion()` is never called either: this is Phase 3's
 * whole point (task item 16) — prove extraction + normalization exist and
 * are trustworthy BEFORE anything is allowed to persist.
 */

import "server-only";

import { validateListing } from "../../validation";
import type { NormalizedListing, ValidationIssue } from "../../types";
import { confirmProductExtraction } from "./confirm";
import { MAX_PRODUCT_PREVIEW_LIMIT, MAX_UNKNOWN_PREVIEW_CANDIDATES } from "./configuration";
import { DEFAULT_DISCOVERY_LIMITS } from "./discovery/config";
import type { FetchBudget } from "./discovery/fetch";
import { safeFetchText } from "./discovery/fetch";
import { getDiscoveredPages, type DiscoveredPageRow } from "./discovery/repository";
import type { PageType } from "./discovery/types";
import { extractProductFromHtml } from "./extract";
import { normalizeRetailerCatalogItem } from "./normalize";
import type { RetailerCatalogItem } from "./types";

/**
 * A URL discovered via a sitemap whose OWN file name/URL contains this
 * word is stronger evidence than an arbitrary unknown page — task item 8.
 * Deliberately just one generic token, not a growing list: real product
 * sitemaps are near-universally named with "product" somewhere in the
 * URL (`product-sitemap.xml`, `sitemap-products-1.xml`, ...).
 */
const PRODUCT_SITEMAP_HINT = "product";

export interface CollectorTarget {
  dataSourceId: string;
  hostname: string;
  marketplaceSlug: string;
  merchantName: string;
  externalMerchantId: string;
}

export type ProductPreviewStatus = "ok" | "fetch_failed" | "extraction_failed" | "validation_failed";

export interface ProductPreviewItem {
  discoveredPageId: string;
  pageUrl: string;
  status: ProductPreviewStatus;
  /**
   * The DISCOVERY-time classification (discovery/classify.ts's own
   * page_type/confidence, URL evidence only) — kept alongside the
   * extraction outcome below so an admin can see BOTH answers side by
   * side (task item 7's "Discovery: X / Extraction: Y"), e.g. a page
   * discovery called `unknown` that extraction goes on to CONFIRM as a
   * real product, or one discovery called a `product` candidate that
   * extraction finds is NOT actually a product page.
   */
  discoveryPageType: PageType;
  discoveryConfidence: number;
  /** Content-based confirmation (confirm.ts) — true only for JSON-LD Product + valid Offer price evidence. Never mutates `discovered_pages` (task item 7) — this is preview-only, ephemeral output. */
  confirmedProduct: boolean;
  confirmationReason: string;
  /** Present only when status === "ok" — the exact NormalizedListing that WOULD be persisted by the existing ingestion pipeline (task's own "preview, not ingestion" framing). */
  listing: NormalizedListing | null;
  /** Present whenever extraction itself succeeded, even if validation later failed — useful for an admin to see what WAS extracted. */
  catalogItem: RetailerCatalogItem | null;
  reasons: string[];
  validationIssues: ValidationIssue[];
  /** A short, safe summary for a failed status — never a raw fetch error or stack trace. */
  message: string | null;
}

export interface CollectProductPreviewResult {
  items: ProductPreviewItem[];
  /** How many `page_type: 'product', discovery_status: 'discovered'` rows exist for this source in total — may exceed the number of `product`-typed items actually previewed when the batch limit was reached. */
  totalEligiblePages: number;
}

/**
 * Selects up to `limit` candidate pages to preview, in priority order
 * (task item 6):
 *
 *   1. Strong `product`-typed candidates (discovery/classify.ts's own
 *      structural URL evidence) — the same set Phase 3 originally read.
 *   2. `unknown`-typed pages discovered via a product-flavored sitemap
 *      (`discovered_from` containing "product" — task item 8's sitemap-
 *      context signal, already persisted on every row with no schema
 *      change needed).
 *   3. Any other `unknown`-typed page, as a last resort.
 *
 * Tiers 2+3 together are hard-capped at MAX_UNKNOWN_PREVIEW_CANDIDATES,
 * independent of how many slots tier 1 left free — classification
 * hardening made `unknown` common and expected (see classify.ts), so this
 * never turns into "fetch a meaningful fraction of the whole site" just
 * because a source has few confidently-typed product pages yet.
 * `category`/`sale`/`sitemap`/`other`/`blocked`/`error` pages are never
 * candidates here.
 */
async function selectCandidatePages(dataSourceId: string, limit: number): Promise<DiscoveredPageRow[]> {
  if (limit <= 0) {
    return [];
  }

  const selected: DiscoveredPageRow[] = [];
  const seenIds = new Set<string>();

  function take(pages: DiscoveredPageRow[], budget: number): number {
    let taken = 0;

    for (const page of pages) {
      if (taken >= budget) {
        break;
      }

      if (!seenIds.has(page.id)) {
        selected.push(page);
        seenIds.add(page.id);
        taken += 1;
      }
    }

    return taken;
  }

  // Tier 1: strong product-typed candidates.
  const productResult = await getDiscoveredPages({
    dataSourceId,
    page: 1,
    pageSize: limit,
    pageType: "product",
    discoveryStatus: "discovered",
  });

  if (productResult.status === "ok") {
    take(productResult.pages, limit);
  }

  const unknownBudget = Math.min(limit - selected.length, MAX_UNKNOWN_PREVIEW_CANDIDATES);

  if (unknownBudget <= 0) {
    return selected;
  }

  // Tier 2: unknown pages discovered via a product-flavored sitemap.
  const sitemapHintedResult = await getDiscoveredPages({
    dataSourceId,
    page: 1,
    pageSize: unknownBudget,
    pageType: "unknown",
    discoveryStatus: "discovered",
    discoveredFromContains: PRODUCT_SITEMAP_HINT,
  });

  const takenFromSitemapHint = sitemapHintedResult.status === "ok" ? take(sitemapHintedResult.pages, unknownBudget) : 0;
  const remainingUnknownBudget = unknownBudget - takenFromSitemapHint;

  if (remainingUnknownBudget <= 0) {
    return selected;
  }

  // Tier 3: any other unknown page, as a last resort — over-fetch slightly
  // so filtering out rows already taken in tier 2 still leaves enough to
  // fill the remaining budget.
  const fallbackResult = await getDiscoveredPages({
    dataSourceId,
    page: 1,
    pageSize: remainingUnknownBudget + seenIds.size,
    pageType: "unknown",
    discoveryStatus: "discovered",
  });

  if (fallbackResult.status === "ok") {
    take(fallbackResult.pages, remainingUnknownBudget);
  }

  return selected;
}

/**
 * Collects up to `limit` (hard-capped at MAX_PRODUCT_PREVIEW_LIMIT) page
 * previews for one retailer source, using selectCandidatePages()'s
 * priority order above. Never fetches a page that is `blocked`
 * (robots-disallowed) or `error` (a previously failed recheck), and never
 * a `category`/`sale`/`sitemap`/`other` page.
 *
 * Individual page failures (fetch, extraction, or validation) never abort
 * the batch — each page's outcome is isolated in its own ProductPreviewItem.
 */
export async function collectProductPreview(target: CollectorTarget, limit: number): Promise<CollectProductPreviewResult> {
  const boundedLimit = Math.max(0, Math.min(limit, MAX_PRODUCT_PREVIEW_LIMIT));

  const [pages, totalProductResult] = await Promise.all([
    selectCandidatePages(target.dataSourceId, boundedLimit),
    getDiscoveredPages({ dataSourceId: target.dataSourceId, page: 1, pageSize: 1, pageType: "product", discoveryStatus: "discovered" }),
  ]);

  const totalEligiblePages = totalProductResult.status === "ok" ? totalProductResult.total : 0;

  if (boundedLimit === 0 || pages.length === 0) {
    return { items: [], totalEligiblePages };
  }

  const budget: FetchBudget = { remaining: boundedLimit };
  const items: ProductPreviewItem[] = [];

  for (const page of pages) {
    items.push(await collectOnePage(page, target, budget));
  }

  return { items, totalEligiblePages };
}

async function collectOnePage(page: DiscoveredPageRow, target: CollectorTarget, budget: FetchBudget): Promise<ProductPreviewItem> {
  const discoveredPageId = page.id;
  const pageUrl = page.normalizedUrl;
  const discoveryPageType = page.pageType;
  const discoveryConfidence = page.pageTypeConfidence;

  try {
    const fetchResult = await safeFetchText({
      url: pageUrl,
      scopeHostname: target.hostname,
      acceptedContentTypes: ["text/html", "application/xhtml+xml"],
      budget,
      timeoutMs: DEFAULT_DISCOVERY_LIMITS.requestTimeoutMs,
      maxRedirects: DEFAULT_DISCOVERY_LIMITS.maxRedirects,
      maxResponseBytes: DEFAULT_DISCOVERY_LIMITS.maxResponseBytes,
    });

    if (!fetchResult.ok) {
      return emptyPreview(discoveredPageId, pageUrl, discoveryPageType, discoveryConfidence, "fetch_failed", `Fetch failed: ${fetchResult.reason}`);
    }

    const extraction = extractProductFromHtml(fetchResult.text, pageUrl, {
      hostname: target.hostname,
      externalMerchantId: target.externalMerchantId,
    });
    // Content-based confirmation (task item 5) — computed regardless of
    // extraction outcome, and NEVER written back to `discovered_pages`
    // (task item 7): this is preview-only, ephemeral output that reports
    // discovery's own classification ALONGSIDE it, never replaces it.
    const confirmation = confirmProductExtraction(extraction);

    if (!extraction.ok) {
      return {
        discoveredPageId,
        pageUrl,
        status: "extraction_failed",
        discoveryPageType,
        discoveryConfidence,
        confirmedProduct: confirmation.confirmed,
        confirmationReason: confirmation.reason,
        listing: null,
        catalogItem: null,
        reasons: extraction.reasons,
        validationIssues: [],
        message: "No reliable product facts found on this page",
      };
    }

    const listing = normalizeRetailerCatalogItem(extraction.item, {
      marketplaceSlug: target.marketplaceSlug,
      merchantName: target.merchantName,
    });
    const validated = validateListing(listing);

    if (!validated.ok) {
      return {
        discoveredPageId,
        pageUrl,
        status: "validation_failed",
        discoveryPageType,
        discoveryConfidence,
        confirmedProduct: confirmation.confirmed,
        confirmationReason: confirmation.reason,
        listing: null,
        catalogItem: extraction.item,
        reasons: extraction.reasons,
        validationIssues: validated.issues,
        message: "Extracted data failed existing listing validation",
      };
    }

    return {
      discoveredPageId,
      pageUrl,
      status: "ok",
      discoveryPageType,
      discoveryConfidence,
      confirmedProduct: confirmation.confirmed,
      confirmationReason: confirmation.reason,
      listing: validated.value,
      catalogItem: extraction.item,
      reasons: extraction.reasons,
      validationIssues: [],
      message: null,
    };
  } catch (error) {
    console.error("[web-crawl-collector] page collection threw:", error);

    return emptyPreview(
      discoveredPageId,
      pageUrl,
      discoveryPageType,
      discoveryConfidence,
      "extraction_failed",
      "Unexpected error while collecting this page"
    );
  }
}

function emptyPreview(
  discoveredPageId: string,
  pageUrl: string,
  discoveryPageType: PageType,
  discoveryConfidence: number,
  status: ProductPreviewStatus,
  message: string
): ProductPreviewItem {
  return {
    discoveredPageId,
    pageUrl,
    status,
    discoveryPageType,
    discoveryConfidence,
    confirmedProduct: false,
    confirmationReason: "Not evaluated — page could not be fetched",
    listing: null,
    catalogItem: null,
    reasons: [],
    validationIssues: [],
    message,
  };
}
