/**
 * One-way, idempotent, DB-only backfill: retailer observations earlier deals already accepted (stored in
 * `deals.reason.marketBenchmark.observations`) become persisted observations, so evidence Cheapskit has already paid
 * for is reusable immediately. No retailer is contacted. Products already folded in are marked in
 * market_intelligence_state ("backfilled"), and the (query_key, url, observed_day) unique key makes re-runs harmless.
 *
 * Source type is not stored on those legacy observations, so it is derived conservatively: a host that is an active
 * Cheapskit retailer source → ESTABLISHED_RETAILER, anything else → VERIFIED_UNKNOWN_RETAILER (LOW: context only).
 */

import "server-only";

import { MARKET } from "./config";
import { hostnameOf } from "./pipeline";
import { buildQueryKey } from "./query-key";
import { classifyObservation } from "./observation-policy";
import { compareVariants } from "./variant";
import type { NewObservationRow } from "./repository";
import type { BackfillDeal } from "./refresh-repository";

type Repo = typeof import("./repository");
type RefreshRepo = typeof import("./refresh-repository");

const DAY_MS = 86_400_000;

export interface BackfillDeps {
  repo?: Repo;
  refreshRepo?: RefreshRepo;
  extractIdentity?: (title: string) => { brand: string | null; model: string | null; variant: string | null };
  now?: Date;
  limit?: number;
}

export function rowsFromDeal(
  deal: BackfillDeal,
  identity: { brand: string | null; model: string | null; variant: string | null },
  knownHosts: ReadonlySet<string>,
  now: Date
): NewObservationRow[] {
  const key = buildQueryKey(identity);

  if (!key) {
    return [];
  }

  const rows: NewObservationRow[] = [];

  for (const observation of deal.observations) {
    const hostname = hostnameOf(observation.url);
    const identityConfidence: "HIGH" | "MEDIUM" | "LOW" = observation.identityConfidence === "HIGH" ? "HIGH" : observation.identityConfidence === "MEDIUM" ? "MEDIUM" : "LOW";
    const verdict = compareVariants(deal.listingTitle, observation.productTitle ?? null, identityConfidence);
    const sourceType = knownHosts.has(hostname) ? ("ESTABLISHED_RETAILER" as const) : ("VERIFIED_UNKNOWN_RETAILER" as const);
    const input = {
      merchantName: observation.merchantName,
      hostname,
      sourceType,
      productTitle: observation.productTitle ?? null,
      price: Number(observation.price),
      url: observation.url,
      availability: "unknown" as const,
      identityConfidence,
      variantSafety: verdict === "mismatched_variant" ? ("ambiguous_variant" as const) : verdict,
      observedAt: observation.observedAt,
      isOfficialRrp: false,
    };

    if (verdict === "mismatched_variant" || hostname === "") continue;

    const classified = classifyObservation(input, now);

    if ("rejected" in classified) continue;

    const observedMs = Date.parse(input.observedAt);

    rows.push({
      query_key: key,
      product_id: deal.productId,
      listing_id: null,
      hostname,
      merchant_name: input.merchantName,
      source_type: sourceType,
      product_title: input.productTitle,
      price: input.price,
      currency: "MYR",
      url: input.url,
      availability: input.availability,
      identity_confidence: identityConfidence,
      variant_safety: input.variantSafety,
      evidence_quality: classified.quality,
      is_official_rrp: false,
      evidence_source: "existing_deal_backfill",
      observed_at: new Date(observedMs).toISOString(),
      observed_day: new Date(observedMs).toISOString().slice(0, 10),
      expires_at: new Date(observedMs + MARKET.EXPIRY_DAYS * DAY_MS).toISOString(),
      metadata: { dealId: deal.dealId },
    });
  }

  return rows;
}

export async function backfillObservationsFromDeals(deps: BackfillDeps = {}): Promise<{ dealsExamined: number; rowsWritten: number }> {
  const repo = deps.repo ?? (await import("./repository"));
  const refreshRepo = deps.refreshRepo ?? (await import("./refresh-repository"));
  const now = deps.now ?? new Date();
  const extract = deps.extractIdentity ?? (await import("@/shopee/product-identity")).extractShopeeProductIdentity;

  const deals = await refreshRepo.loadBackfillDeals(deps.limit ?? 30);

  if (!deals || deals.length === 0) {
    return { dealsExamined: 0, rowsWritten: 0 };
  }

  const states = await repo.loadStates([...new Set(deals.map((deal) => deal.productId))]);

  if (states === null) {
    return { dealsExamined: 0, rowsWritten: 0 };
  }

  const pending = deals.filter((deal) => !states.has(deal.productId));

  if (pending.length === 0) {
    return { dealsExamined: 0, rowsWritten: 0 };
  }

  const knownHosts = (await refreshRepo.loadKnownRetailerHostnames()) ?? new Set<string>();
  const rows = pending.flatMap((deal) => rowsFromDeal(deal, extract(deal.listingTitle), knownHosts, now));

  if (rows.length > 0 && !(await repo.upsertObservations(rows))) {
    return { dealsExamined: pending.length, rowsWritten: 0 }; // leave unmarked so it retries
  }

  await repo.markBackfilled([...new Set(pending.map((deal) => deal.productId))], now);

  return { dealsExamined: pending.length, rowsWritten: rows.length };
}
