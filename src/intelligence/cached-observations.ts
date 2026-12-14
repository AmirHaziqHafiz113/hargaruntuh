/**
 * Persisted market observations as a cache for the Shopee acquisition path.
 *
 *  - fetchCachedMarketObservations: the bounded provider's `fetchCached` seam — existing Cheapskit listings (unchanged)
 *    PLUS still-fresh stored retailer/RRP observations for this identity key. When the combined credible evidence
 *    already reaches the provider's own threshold, it skips Tavily and every retailer fetch for this run.
 *  - persistAcceptedObservations: writes the observations a run accepted so the NEXT run (and the refresh job) can reuse them.
 *
 * Variant safety is re-checked at read time against THIS candidate's title (a stored observation for a different
 * capacity must not leak in), and only observations that would count toward a reference (quality HIGH/MEDIUM) are
 * handed to the benchmark — LOW ones stay as context in the table.
 */

import type { MarketPriceObservation, MarketPriceProviderResult, MarketPriceQuery } from "@/shopee/market/types";

import { MARKET } from "./config";
import { classifyObservation } from "./observation-policy";
import { hostnameOf, toObservationInputs } from "./pipeline";
import { buildQueryKey } from "./query-key";
import type { StoredObservation, NewObservationRow } from "./repository";
import type { ObservationInput } from "./types";

const DAY_MS = 86_400_000;

type Repo = Pick<typeof import("./repository"), "loadObservationsByKey" | "upsertObservations">;
type ExistingProvider = (query: MarketPriceQuery) => Promise<MarketPriceProviderResult>;

export interface CachedObservationDeps {
  repo?: Repo;
  existing?: ExistingProvider;
  now?: Date;
}

function toMarketObservation(stored: StoredObservation, input: ObservationInput): MarketPriceObservation {
  return {
    merchantName: stored.merchantName,
    productTitle: stored.productTitle,
    price: stored.price,
    url: stored.url,
    availability: input.availability,
    sourceType: stored.sourceType,
    observedAt: stored.observedAt,
    identityConfidence: stored.identityConfidence,
  };
}

/** Stored observations that still qualify for THIS query, as benchmark input. Pure given the stored rows. */
export function selectUsableStoredObservations(stored: readonly StoredObservation[], query: MarketPriceQuery, now: Date): MarketPriceObservation[] {
  const inputs = toObservationInputs(
    stored.map((row) => toMarketObservation(row, row)),
    query.shopeeTitle ?? null
  );
  const usable: MarketPriceObservation[] = [];

  inputs.forEach((input, index) => {
    if (input.variantVerdict === "mismatched_variant") {
      return;
    }

    const result = classifyObservation(input, now);

    if ("quality" in result && result.quality !== "LOW") {
      usable.push(toMarketObservation(stored[index], input));
    }
  });

  return usable;
}

export async function fetchCachedMarketObservations(query: MarketPriceQuery, deps: CachedObservationDeps = {}): Promise<MarketPriceProviderResult> {
  const repo = deps.repo ?? (await import("./repository"));
  const existing = deps.existing ?? (await import("@/shopee/market/existing-data-provider")).fetchExistingCheapskitMarketObservations;
  const now = deps.now ?? new Date();
  const key = buildQueryKey(query);

  const [own, stored] = await Promise.all([existing(query), key ? repo.loadObservationsByKey(key, now) : Promise.resolve(null)]);
  const merged = [...own.observations];
  const seen = new Set(merged.map((observation) => observation.url));

  for (const observation of selectUsableStoredObservations(stored ?? [], query, now)) {
    if (!seen.has(observation.url)) {
      seen.add(observation.url);
      merged.push(observation);
    }
  }

  return { observations: merged };
}

/** Converts accepted observations to rows and upserts them (ONE request). Marketplace-derived observations are not stored (they are Cheapskit's own listings). */
export async function persistAcceptedObservations(
  query: MarketPriceQuery,
  observations: readonly MarketPriceObservation[],
  context: { productId?: string | null; listingId?: string | null } = {},
  deps: CachedObservationDeps = {}
): Promise<boolean> {
  const key = buildQueryKey(query);

  if (!key) {
    return false;
  }

  const now = deps.now ?? new Date();
  const candidates = observations.filter((observation) => observation.sourceType !== "MARKETPLACE");
  const inputs = toObservationInputs(candidates, query.shopeeTitle ?? null);
  const rows: NewObservationRow[] = [];

  inputs.forEach((input, index) => {
    if (input.variantVerdict === "mismatched_variant" || input.hostname === "") {
      return;
    }

    const classified = classifyObservation(input, now);

    if ("rejected" in classified) {
      return;
    }

    const observedMs = Date.parse(input.observedAt);
    const rrp = input.isOfficialRrp;
    const expiryDays = rrp ? MARKET.RRP_EXPIRY_DAYS : MARKET.EXPIRY_DAYS;

    rows.push({
      query_key: key,
      product_id: context.productId ?? null,
      listing_id: context.listingId ?? null,
      hostname: input.hostname || hostnameOf(candidates[index].url),
      merchant_name: input.merchantName,
      source_type: input.sourceType,
      product_title: input.productTitle,
      price: input.price,
      currency: "MYR",
      url: input.url,
      availability: input.availability,
      identity_confidence: input.identityConfidence,
      variant_safety: input.variantSafety,
      evidence_quality: classified.quality,
      is_official_rrp: rrp,
      evidence_source: rrp ? "official_rrp" : "retail_acquisition",
      observed_at: new Date(observedMs).toISOString(),
      observed_day: new Date(observedMs).toISOString().slice(0, 10),
      expires_at: new Date(observedMs + expiryDays * DAY_MS).toISOString(),
      metadata: {},
    });
  });

  if (rows.length === 0) {
    return true;
  }

  const repo = deps.repo ?? (await import("./repository"));

  return repo.upsertObservations(rows);
}
