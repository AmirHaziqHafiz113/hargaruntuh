/**
 * persistNormalizedListingObservation — the shared factual-observation
 * persistence boundary BELOW runIngestion() (production-diagnosis follow-up:
 * "watcher must not require a brand-new source-level import job for every
 * product").
 *
 * runIngestion() (ingest.ts) exists to drive a whole BATCH/FEED adapter
 * through one `import_runs` row: source-level activity gating, one-inflight-
 * per-source locking (0007_import_overlap_guard.sql's
 * `import_runs_one_inflight_per_source`), heartbeat/cancellation, and
 * `import_errors` bookkeeping — all genuinely necessary for a long-running
 * Shopee/feed/manual-collection pass, and all things a CONTINUOUS per-
 * product watcher observation neither needs nor should pay for. The
 * watcher already has ONE normalized, price-observable listing per call —
 * it needs validation + identity + merchant/product/listing persistence +
 * price_history semantics, nothing about "a run".
 *
 * This function is that lower boundary: the EXACT same primitives
 * runIngestion()'s own per-item processItem() calls — validateListing(),
 * loadMarketplaceIds()/loadCategoryIds(), resolveMerchantId(),
 * persistListing(), insertPriceHistory() — with zero new persistence logic
 * and zero `import_runs`/`import_errors` involvement. Both runIngestion()
 * and this function bottom out in the SAME repository.ts writes, so there
 * is exactly one place that ever inserts/updates a product, a listing, or a
 * price_history row — never two competing implementations.
 *
 * Server-only.
 */

import "server-only";

import { resolveCanonicalProductCategory } from "./category-resolver";
import {
  insertPriceHistory,
  loadCategoryIds,
  loadMarketplaceIds,
  persistListing,
  resolveMerchantId,
  shouldRecordPriceHistorySnapshot,
} from "./repository";
import type { NormalizedListing } from "./types";
import { validateListing } from "./validation";

export type ListingObservationErrorCode = "validation_failed" | "unknown_marketplace" | "persist_failed";

export type ListingObservationResult =
  | { ok: true; listingId: string; productId?: string; created: boolean; priceChanged: boolean }
  | { ok: false; code: ListingObservationErrorCode; reason: string };

function toMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return typeof error === "string" ? error : "Unknown error";
}

const MAX_REASON_LENGTH = 200;

function describeIssues(issues: Array<{ field: string; code: string }>): string {
  const joined = issues.map((issue) => `${issue.field}:${issue.code}`).join(", ");

  return joined.length > MAX_REASON_LENGTH ? `${joined.slice(0, MAX_REASON_LENGTH)}…` : joined;
}

/**
 * Persists one already-normalized listing observation — product/listing
 * upsert plus a NEW price_history row only when the price actually moved
 * (identical rule to runIngestion()'s own processItem, reusing the SAME
 * `result.priceChanged` flag persistListing() already computes). Never
 * throws: every failure mode returns a typed `{ ok: false, code, reason }`,
 * mirroring runIngestion()'s own IngestionErrorCode vocabulary for the
 * subset of failures that can actually occur at this layer (no adapter
 * load, no source-activity gate, no run-level failure exist here at all).
 *
 * Deliberately does NOT decide whether this observation is a deal — it has
 * no opinion on `deals` whatsoever. Callers (src/deals/website-candidate.ts)
 * decide what to do with a successful `listingId` next.
 */
export async function persistNormalizedListingObservation(listing: NormalizedListing): Promise<ListingObservationResult> {
  const validation = validateListing(listing);

  if (!validation.ok) {
    return { ok: false, code: "validation_failed", reason: describeIssues(validation.issues) };
  }

  const validated = validation.value;

  let marketplaceId: string | undefined;

  try {
    const marketplaceIds = await loadMarketplaceIds();

    marketplaceId = marketplaceIds.get(validated.marketplaceSlug);
  } catch (error) {
    return { ok: false, code: "persist_failed", reason: toMessage(error) };
  }

  // Marketplaces are never auto-created — the SAME rule runIngestion()'s
  // own processItem() enforces.
  if (marketplaceId === undefined) {
    return { ok: false, code: "unknown_marketplace", reason: `Unknown marketplace slug "${validated.marketplaceSlug}"` };
  }

  try {
    // Categories are never auto-created either; an unknown/absent one is
    // stored as null rather than rejecting an otherwise-valid observation —
    // identical leniency to processItem()'s own categoryId resolution. The
    // shared resolver (category-resolver.ts) prefers an explicit
    // categorySlug the adapter/caller already supplied, and only falls back
    // to deterministic title classification when none was given — this is
    // what lets a new product created here (createProduct() inside
    // persistListing() only ever runs for a genuinely NEW product, never an
    // existing one) receive a canonical category automatically, without
    // ever touching an existing product's category_id.
    const resolution = resolveCanonicalProductCategory({
      explicitCategorySlug: validated.categorySlug,
      title: validated.title,
    });
    const categoryId = resolution.slug === null ? null : ((await loadCategoryIds()).get(resolution.slug) ?? null);

    const merchantId = await resolveMerchantId({
      marketplaceId,
      externalMerchantId: validated.externalMerchantId,
      name: validated.merchantName,
      storeUrl: validated.merchantStoreUrl,
      isOfficial: validated.merchantIsOfficial,
    });

    const result = await persistListing(validated, { marketplaceId, merchantId, categoryId });

    if (await shouldRecordPriceHistorySnapshot(result.listingId, result.priceChanged)) {
      await insertPriceHistory(result.listingId, validated.currentPrice, validated.originalPrice);
    }

    return { ok: true, listingId: result.listingId, created: result.created, priceChanged: result.priceChanged };
  } catch (error) {
    return { ok: false, code: "persist_failed", reason: toMessage(error) };
  }
}
