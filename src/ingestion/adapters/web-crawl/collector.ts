/**
 * The product collector. Selects eligible `discovered_pages` rows
 * (selectCandidatePages, below), fetches each one's HTML through
 * discovery/fetch.ts's SAME safe-fetch helper discovery itself uses,
 * extracts + confirms + assesses price observability (extract.ts) +
 * normalizes + validates, and returns a PREVIEW result only.
 *
 * REWRITTEN alongside extract.ts's core-model split: a page's outcome is
 * no longer binary "extracted or failed" — it can be a CONFIRMED product
 * with NO observable price (`status: "monitored"`), never mistaken for a
 * failure. Every item reports discovery's own URL-only classification
 * ALONSIDE the content-based confirmation/price/availability outcome —
 * never one silently replacing the other — and `discovered_pages` is
 * never written back to from here.
 *
 * NEVER writes to products/listings/price_history/deals/social_posts — this
 * file does not import src/ingestion/repository.ts, src/deals/repository.ts,
 * or src/social/* at all, which is what actually guarantees that, not just a
 * convention. `runIngestion()` is never called either: this phase proves
 * extraction + normalization exist and are trustworthy BEFORE anything is
 * allowed to persist. `isRetailerProductIngestionReady()` (ingestion-gate.ts)
 * is used only to LABEL which preview rows WOULD be eligible later — never
 * to actually ingest them.
 *
 * Deal-first monitoring priority (loadKnownDealProductUrls, below) is the
 * ONE narrow, deliberate READ exception: collectProductPageChunk() looks up
 * which already-discovered product URLs correspond to a LIVE Cheapskit
 * `deals` row right now, purely to decide WHICH pages are worth spending
 * the limited per-run fetch budget on first (Cheapskit exists to surface
 * discounted products, not catalogue every page a retailer has) — it never
 * writes to `deals`/`listings`, and this signal never feeds back into
 * whether a page IS a deal, only whether it is worth re-checking soon. See
 * monitoring-priority.ts's own doc for the full reasoning.
 *
 * -----------------------------------------------------------------------------
 * Role since the Continuous Deal-Watcher foundation (src/watcher/*)
 * -----------------------------------------------------------------------------
 * This module is NOT deleted and NOT modified for that task — it remains
 * exactly as capable as before. Its ROLE changes: it is no longer the
 * PRIMARY continuous deal-discovery strategy. That is now src/watcher/'s
 * job — a change-first check of identified deal/sale/clearance pages
 * (`discovered_pages.page_type = 'sale'`), which only ever fetches a
 * product page when something on a watched deal page actually changed.
 * This collector's own `product`-typed, catalogue-wide chunked sweep stays
 * available as:
 *   - a MANUAL fallback ("Collect Products" in admin, unchanged),
 *   - INITIAL discovery for a newly onboarded retailer (before enough
 *     watch-page history exists to rely on change-first checks alone),
 *   - a HISTORICAL/periodic monitoring fallback for product pages that
 *     never surface on any watched deal page at all.
 * Nothing in src/watcher/ imports from this file, and nothing here imports
 * from src/watcher/ — the two are deliberately independent, reusing only
 * the SAME lower-level building blocks (extract.ts, normalize.ts,
 * validation.ts, discovery/fetch.ts) that both this collector and the
 * watcher's own per-page inspection compose.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import { validateListing } from "../../validation";
import type { NormalizedListing, ValidationIssue } from "../../types";
import { MAX_PRODUCT_BATCH_CEILING, MAX_UNKNOWN_PREVIEW_CANDIDATES } from "./configuration";
import { DEFAULT_DISCOVERY_LIMITS } from "./discovery/config";
import type { FetchBudget } from "./discovery/fetch";
import { safeFetchText } from "./discovery/fetch";
import { getDiscoveredPages, type DiscoveredPageRow } from "./discovery/repository";
import type { PageType } from "./discovery/types";
import { extractProductFromHtml } from "./extract";
import { isRetailerProductIngestionReady } from "./ingestion-gate";
import { isPromoPageProvenance } from "./monitoring-priority";
import { normalizeRetailerCatalogItem } from "./normalize";
import type { AvailabilityStatus, ExtractionMethod, ProductOutcome } from "./types";

/**
 * A URL discovered via a sitemap whose OWN file name/URL contains this
 * word is stronger evidence than an arbitrary unknown page. Deliberately
 * just one generic token, not a growing list: real product sitemaps are
 * near-universally named with "product" somewhere in the URL
 * (`product-sitemap.xml`, `sitemap-products-1.xml`, ...).
 */
const PRODUCT_SITEMAP_HINT = "product";

export interface CollectorTarget {
  dataSourceId: string;
  hostname: string;
  marketplaceSlug: string;
  merchantName: string;
  externalMerchantId: string;
}

/**
 * `ok` = confirmed/probable product AND a valid NormalizedListing was
 * produced and validated (ready for Phase 4 ingestion later).
 * `monitored` = a confirmed/probable product, but no observable price (or
 * validation failed for a reason OTHER than a missing price) — worth
 * tracking, not yet ingestible. Never conflated with a failure.
 * `fetch_failed`/`extraction_failed` reserved for actual failures (task
 * item 15) — fetch/network errors, or NO meaningful product evidence at
 * all (confirmation outcome `not_product`).
 */
export type ProductPreviewStatus = "ok" | "monitored" | "fetch_failed" | "extraction_failed" | "validation_failed";

export interface ProductPreviewItem {
  discoveredPageId: string;
  pageUrl: string;
  status: ProductPreviewStatus;
  /** Discovery's own URL-only classification (discovery/classify.ts) — shown ALONGSIDE the extraction outcome, never replaced by it. */
  discoveryPageType: PageType;
  discoveryConfidence: number;

  productOutcome: ProductOutcome;
  confirmedProduct: boolean;
  confirmationConfidence: number;
  confirmationEvidence: string[];

  priceObservable: boolean;
  currentPrice: number | null;
  referencePrice: number | null;
  currency: string | null;
  priceReason: string;

  title: string | null;
  sku: string | null;
  identity: string | null;
  availability: AvailabilityStatus | null;
  brand: string | null;
  imageUrl: string | null;
  extractionMethod: ExtractionMethod | null;

  /** True when this item meets isRetailerProductIngestionReady() — informational only; nothing actually ingests it in this phase. */
  ingestionReady: boolean;

  /** Present only when status === "ok" — the exact NormalizedListing that WOULD be persisted by the existing ingestion pipeline. */
  listing: NormalizedListing | null;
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
 * Selects up to `limit` candidate pages to preview, in priority order:
 *
 *   1. Strong `product`-typed candidates (discovery/classify.ts's own
 *      structural URL evidence).
 *   2. `unknown`-typed pages discovered via a product-flavored sitemap
 *      (`discovered_from` containing "product").
 *   3. Any other `unknown`-typed page, as a last resort.
 *
 * Tiers 2+3 together are hard-capped at MAX_UNKNOWN_PREVIEW_CANDIDATES,
 * independent of how many slots tier 1 left free. `category`/`sale`/
 * `sitemap`/`other`/`blocked`/`error` pages are never candidates here.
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
 * Collects up to `limit` page previews for one retailer source, using
 * selectCandidatePages()'s priority order. `limit` is hard-capped at
 * MAX_PRODUCT_BATCH_CEILING regardless of caller — the SAFE DEFAULT for
 * any given call is the caller's own concern (MAX_PRODUCT_PREVIEW_LIMIT
 * for an interactive preview, MAX_PRODUCT_PAGES_PER_MONITORING_RUN for a
 * real collection run — see configuration.ts). Individual page failures
 * (fetch, extraction, or validation) never abort the batch.
 */
export async function collectProductPreview(target: CollectorTarget, limit: number): Promise<CollectProductPreviewResult> {
  const boundedLimit = Math.max(0, Math.min(limit, MAX_PRODUCT_BATCH_CEILING));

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

export interface CollectProductPageChunkResult {
  items: ProductPreviewItem[];
  /**
   * How many `page_type: 'product', discovery_status: 'discovered'` rows
   * exist for this source in total — the RAW count, not clamped to any
   * per-run planning cap. The caller (the chunked web-crawl adapter) is
   * responsible for capping the effective target against
   * MAX_PRODUCT_PAGES_PER_MONITORING_RUN when deciding whether a chunk was
   * the last one.
   */
  totalEligiblePages: number;
}

/**
 * Which `discovered_pages.normalized_url` values, for this marketplace,
 * currently correspond to a live Cheapskit `deals` row (`active` or
 * `candidate`) — deal-first monitoring priority's HIGHEST tier (task item
 * 7 #1: "known active/candidate Cheapskit deal listings"). Read-only,
 * bounded (an active/candidate set is realistically small per retailer),
 * and matched by exact URL equality against `listings.product_url` — the
 * same value extract.ts/normalize.ts already stamp onto both
 * `discovered_pages.normalized_url` and the resulting listing when no
 * `<link rel=canonical>` override exists, which is the common case.
 *
 * Never throws; a lookup failure degrades to an empty set (falls through
 * to ordinary, unprioritized selection) rather than blocking collection.
 */
async function loadKnownDealProductUrls(marketplaceSlug: string): Promise<Set<string>> {
  try {
    const { data, error } = await supabaseAdmin
      .from("deals")
      .select("listing:listings!inner ( product_url, marketplace:marketplaces!inner ( slug ) )")
      .in("status", ["active", "candidate"])
      .eq("listing.marketplace.slug", marketplaceSlug);

    if (error) {
      console.error("[web-crawl-collector] known-deal URL lookup failed:", error.message);

      return new Set();
    }

    const rows = (data ?? []) as unknown as Array<{ listing: { product_url: string } | null }>;

    return new Set(rows.map((row) => row.listing?.product_url).filter((url): url is string => typeof url === "string"));
  } catch (error) {
    console.error("[web-crawl-collector] known-deal URL lookup threw:", error);

    return new Set();
  }
}

/**
 * Selects and collects exactly one deterministic, cursor-addressed slice of
 * up to `chunkSize` product-typed discovered pages — the resumable
 * counterpart to collectProductPreview() above, built for the chunked
 * website-collection flow (src/operations/imports/run-source.ts) rather
 * than a single one-shot batch.
 *
 * Deal-first priority (task section 5/7), two tiers, queried separately so
 * each keeps its own simple, stable pagination (getDiscoveredPages's
 * `offset` param — see that module's own doc for why page/pageSize alone
 * cannot address a chunk boundary that falls mid-tier):
 *
 *   1. HIGHEST — pages whose URL is a known active/candidate Cheapskit deal
 *      right now (loadKnownDealProductUrls). Realistically small per
 *      retailer, so this tier is normally exhausted within the first
 *      chunk or two of a run.
 *   2. Everything else — the SAME `product`-typed, `discovered` query this
 *      function has always used, offset past however much of tier 1 has
 *      already been consumed by earlier chunks of this run. Within the one
 *      small page just fetched (never a second query), pages whose
 *      `discovered_from` reads as a promo/clearance/sale section
 *      (isPromoPageProvenance) are moved to the front — a free, local
 *      tie-break using data already in hand, task item 7 #3.
 *
 * A known-deal page is NOT excluded from tier 2 once tier 1 is exhausted —
 * an accepted, documented simplification: persistence is idempotent
 * (src/ingestion/repository.ts), so the only cost of a rare re-visit within
 * one run is one harmless extra fetch, never a correctness issue.
 *
 * Deliberately narrower than selectCandidatePages(): ONLY strong
 * `product`-typed, `discovered` pages are ever chunked through — the
 * `unknown`-typed sitemap-hinted/fallback tiers that function uses to fill
 * out a small interactive PREVIEW are intentionally NOT included here. Those
 * tiers are unordered/uncursored by design (a small, bounded, best-effort
 * top-up for a preview), so cursoring through them across many separate
 * chunk calls could either loop on the same handful of pages forever or
 * skip pages non-deterministically. A real collection relying only on
 * confidently product-classified pages is the conservative, CORRECT choice
 * for unattended, resumable monitoring — never a regression for a retailer
 * with enough classified product pages, which is the common case.
 *
 * `cursor` MUST be a value this function itself has previously reported
 * back via `cursor + items.length`. discovery/repository.ts's stable
 * `(last_discovered_at desc, id asc)` order (within each tier) is what
 * makes this safe to call repeatedly across separate Worker invocations
 * and still visit each page exactly once.
 */
export async function collectProductPageChunk(
  target: CollectorTarget,
  cursor: number,
  chunkSize: number
): Promise<CollectProductPageChunkResult> {
  const boundedChunkSize = Math.max(0, Math.min(chunkSize, MAX_PRODUCT_BATCH_CEILING));

  if (boundedChunkSize === 0) {
    return { items: [], totalEligiblePages: 0 };
  }

  const knownDealUrls = Array.from(await loadKnownDealProductUrls(target.marketplaceSlug));

  let tier1Total = 0;
  const selectedPages: DiscoveredPageRow[] = [];

  if (knownDealUrls.length > 0) {
    const tier1 = await getDiscoveredPages({
      dataSourceId: target.dataSourceId,
      page: 1,
      pageSize: boundedChunkSize,
      offset: cursor,
      pageType: "product",
      discoveryStatus: "discovered",
      normalizedUrlIn: knownDealUrls,
    });

    if (tier1.status === "ok") {
      tier1Total = tier1.total;

      if (cursor < tier1Total) {
        selectedPages.push(...tier1.pages);
      }
    }
  }

  // Tier 2 is UNFILTERED — it already represents the full universe of
  // `product`-typed, `discovered` pages (tier 1 is a differently-ORDERED
  // subset of that same universe, never an additional one), so its own
  // `.total` IS totalEligiblePages on its own — never tier1Total + this.
  // Always queried (even once tier 1 alone fills the chunk) purely to learn
  // that accurate total; a `pageSize` of at least 1 keeps the underlying
  // `.range()` call valid regardless of how much budget tier 1 left.
  const remainingBudget = boundedChunkSize - selectedPages.length;
  const ordinaryOffset = Math.max(0, cursor - tier1Total);

  const tier2 = await getDiscoveredPages({
    dataSourceId: target.dataSourceId,
    page: 1,
    pageSize: Math.max(remainingBudget, 1),
    offset: ordinaryOffset,
    pageType: "product",
    discoveryStatus: "discovered",
  });

  const totalEligiblePages = tier2.status === "ok" ? tier2.total : tier1Total;

  if (tier2.status === "ok" && remainingBudget > 0) {
    // Free, local re-priority (task item 7 #3): within this one already-
    // fetched, already-small page, a page discovered from a promo/
    // clearance/sale section moves to the front — no extra query.
    const prioritized = [...tier2.pages]
      .slice(0, remainingBudget)
      .sort((a, b) => {
        const aPromo = isPromoPageProvenance(a.discoveredFrom) ? 0 : 1;
        const bPromo = isPromoPageProvenance(b.discoveredFrom) ? 0 : 1;

        return aPromo - bPromo;
      });

    selectedPages.push(...prioritized);
  }

  if (selectedPages.length === 0) {
    return { items: [], totalEligiblePages };
  }

  const budget: FetchBudget = { remaining: boundedChunkSize };
  const items: ProductPreviewItem[] = [];

  for (const page of selectedPages) {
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
      operation: "product_detail",
    });

    if (!fetchResult.ok) {
      return emptyPreview(discoveredPageId, pageUrl, discoveryPageType, discoveryConfidence, "fetch_failed", `Fetch failed: ${fetchResult.reason}`);
    }

    const extraction = extractProductFromHtml(fetchResult.text, pageUrl, {
      hostname: target.hostname,
      externalMerchantId: target.externalMerchantId,
    });
    const { item, confirmation, price, reasons } = extraction;

    if (confirmation.outcome === "not_product") {
      return {
        discoveredPageId,
        pageUrl,
        status: "extraction_failed",
        discoveryPageType,
        discoveryConfidence,
        productOutcome: confirmation.outcome,
        confirmedProduct: false,
        confirmationConfidence: confirmation.confirmationConfidence,
        confirmationEvidence: confirmation.confirmationEvidence,
        priceObservable: false,
        currentPrice: null,
        referencePrice: null,
        currency: null,
        priceReason: price.priceReason,
        title: null,
        sku: null,
        identity: null,
        availability: null,
        brand: null,
        imageUrl: null,
        extractionMethod: null,
        ingestionReady: false,
        listing: null,
        reasons,
        validationIssues: [],
        message: "No meaningful product evidence found on this page",
      };
    }

    const commonFields = {
      discoveredPageId,
      pageUrl,
      discoveryPageType,
      discoveryConfidence,
      productOutcome: confirmation.outcome,
      confirmedProduct: confirmation.confirmedProduct,
      confirmationConfidence: confirmation.confirmationConfidence,
      confirmationEvidence: confirmation.confirmationEvidence,
      priceObservable: price.priceObservable,
      currentPrice: price.currentPrice,
      referencePrice: price.referencePrice,
      currency: price.currency,
      priceReason: price.priceReason,
      title: item.title,
      sku: item.sku,
      identity: item.externalProductId,
      availability: item.availability,
      brand: item.brand,
      imageUrl: item.imageUrl,
      extractionMethod: item.extractionMethod,
      reasons,
    };

    if (!price.priceObservable) {
      // A confirmed/probable product with no observable price is
      // MONITORED inventory, never a failure — task item 17.
      return {
        ...commonFields,
        status: "monitored",
        ingestionReady: false,
        listing: null,
        validationIssues: [],
        message: null,
      };
    }

    const listing = normalizeRetailerCatalogItem(item, price, {
      marketplaceSlug: target.marketplaceSlug,
      merchantName: target.merchantName,
    });

    if (!listing) {
      // Defensive: normalizeRetailerCatalogItem only returns null when
      // price.currentPrice is null, already excluded by the branch above.
      return { ...commonFields, status: "monitored", ingestionReady: false, listing: null, validationIssues: [], message: null };
    }

    const validated = validateListing(listing);

    if (!validated.ok) {
      return {
        ...commonFields,
        status: "validation_failed",
        ingestionReady: false,
        listing: null,
        validationIssues: validated.issues,
        message: "Extracted data failed existing listing validation",
      };
    }

    const ingestionReady = isRetailerProductIngestionReady({
      confirmedProduct: confirmation.confirmedProduct,
      priceObservable: price.priceObservable,
      hasStableIdentity: true, // extract.ts always resolves at least the deterministic URL fallback
      currency: price.currency,
      productUrl: item.productUrl,
    });

    return {
      ...commonFields,
      status: "ok",
      ingestionReady,
      listing: validated.value,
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
    productOutcome: "not_product",
    confirmedProduct: false,
    confirmationConfidence: 0,
    confirmationEvidence: [],
    priceObservable: false,
    currentPrice: null,
    referencePrice: null,
    currency: null,
    priceReason: "Not evaluated",
    title: null,
    sku: null,
    identity: null,
    availability: null,
    brand: null,
    imageUrl: null,
    extractionMethod: null,
    ingestionReady: false,
    listing: null,
    reasons: [],
    validationIssues: [],
    message,
  };
}
