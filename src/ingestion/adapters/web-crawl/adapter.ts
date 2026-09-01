/**
 * The web-crawl IngestionAdapter — constructible and fully functional, but
 * deliberately NOT registered in src/ingestion/registry.ts (task item 14).
 *
 * A web-crawl "source" is one `data_sources` row per onboarded retailer
 * (Phase 1) with its own unique slug — the registry's
 * `checkConfiguration: () => SourceConfigurationCheck` shape assumes ONE
 * global readiness answer for one fixed, code-reviewed slug (see every
 * existing registry entry — 'local-fixture', 'shopee-my'), which cannot
 * express "is THIS retailer's row configured" across many dynamically
 * created slugs. Registering a generic 'web-crawl' entry today would
 * either be meaningless (answer the same for every retailer regardless of
 * its real state) or require redesigning the registry itself — out of
 * scope for this phase ("do not redesign existing ingestion/deal
 * architecture"). See configuration.ts's own doc for the per-source
 * readiness check this adapter and a future registration would both use.
 *
 * `load()` reuses collector.ts's own collectProductPreview() for the
 * fetch/extract/confirm/price/normalize/validate work (never a second
 * HTTP client, never duplicated extraction logic) and returns ONLY the
 * already-validated NormalizedListing for items collector.ts itself
 * marked `ingestionReady` (confirmed product + observable price + stable
 * identity + valid currency + safe URL — see ingestion-gate.ts). A
 * confirmed product with no observable price (`status: "monitored"`) is
 * correctly excluded here — it is tracked inventory, not yet ingestible.
 * `normalize()` stays a real, separate step (matching every other
 * IngestionAdapter's load-returns-raw/normalize-translates-one contract)
 * even though the value has already been computed — it only re-validates
 * the shape defensively, the same "raw arrives as `unknown` from the
 * generic engine" guard every adapter in this codebase applies.
 *
 * `options.chunk` (optional) switches `load()` to the resumable, cursor-
 * addressed collector.ts's collectProductPageChunk() instead — used by the
 * dynamic-registry.ts web-crawl resolution to fix a production incident
 * (a full 50-page sequential collection exceeding Cloudflare's Cron
 * Trigger wall-clock limit and leaving `import_runs` stuck `running`
 * forever). `chunk.progress` is written into by `load()` after it resolves
 * so the caller (src/operations/imports/run-source.ts) can decide whether
 * another chunk is still needed — a plain mutable sink rather than a
 * change to the generic `IngestionAdapter.load()` return shape, so every
 * OTHER adapter's contract (Shopee, fixture) is completely unaffected.
 */

import type { IngestionAdapter, NormalizedListing } from "../../types";
import { collectProductPageChunk, collectProductPreview, type CollectorTarget } from "./collector";
import { MAX_PRODUCT_PREVIEW_LIMIT } from "./configuration";

/** One chunk request/response pair for the resumable website-collection flow — see this module's own doc. */
export interface WebCrawlChunkRequest {
  /** How many product pages prior chunks of THIS run have already examined — 0 for a brand-new run. */
  cursor: number;
  /** How many product pages this ONE call may fetch — MAX_WEBSITE_PAGES_PER_CHUNK in production, never the full monitoring-run batch. */
  chunkSize: number;
  /** Written by load() once it resolves. Read by the caller afterward — never read by anything inside this module. */
  progress: { pagesExamined: number; totalEligiblePages: number };
}

export interface WebCrawlAdapterOptions {
  /** Must match this retailer's own `data_sources.slug` (Phase 1's onboarding). */
  sourceSlug: string;
  target: CollectorTarget;
  /** Defaults to, and is hard-capped at, MAX_PRODUCT_PREVIEW_LIMIT — never a caller-supplied unbounded batch. Ignored when `chunk` is set. */
  limit?: number;
  /** See this module's own doc — set only by the chunked website-collection flow. */
  chunk?: WebCrawlChunkRequest;
}

const REQUIRED_LISTING_FIELDS = [
  "marketplaceSlug",
  "externalProductId",
  "externalMerchantId",
  "merchantName",
  "title",
  "currentPrice",
  "currency",
  "productUrl",
] as const;

/** Light runtime shape-check before handing a raw item back as a NormalizedListing — `raw` arrives as `unknown` from the generic engine, the same defensive guard every adapter in this codebase applies (e.g. src/ingestion/adapters/shopee-my/adapter.ts). */
function assertNormalizedListingShape(raw: unknown): NormalizedListing {
  if (raw === null || typeof raw !== "object") {
    throw new Error("Web-crawl listing must be an object");
  }

  const candidate = raw as Partial<NormalizedListing>;

  if (REQUIRED_LISTING_FIELDS.some((field) => candidate[field] === undefined)) {
    throw new Error(`Web-crawl listing is missing one of: ${REQUIRED_LISTING_FIELDS.join(", ")}`);
  }

  return candidate as NormalizedListing;
}

export function createWebCrawlAdapter(options: WebCrawlAdapterOptions): IngestionAdapter {
  return {
    sourceSlug: options.sourceSlug,

    async load(): Promise<unknown[]> {
      if (options.chunk) {
        const { cursor, chunkSize, progress } = options.chunk;
        const result = await collectProductPageChunk(options.target, cursor, chunkSize);

        progress.pagesExamined = result.items.length;
        progress.totalEligiblePages = result.totalEligiblePages;

        return result.items.filter((item) => item.ingestionReady && item.listing !== null).map((item) => item.listing);
      }

      const result = await collectProductPreview(options.target, options.limit ?? MAX_PRODUCT_PREVIEW_LIMIT);

      return result.items.filter((item) => item.ingestionReady && item.listing !== null).map((item) => item.listing);
    },

    normalize(raw: unknown): NormalizedListing {
      return assertNormalizedListingShape(raw);
    },
  };
}
