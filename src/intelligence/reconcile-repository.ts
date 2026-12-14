/**
 * Database access for deal-snapshot reconciliation. Database only — never a retailer, Tavily, Apify or DeepSeek call.
 * Every read degrades to null (= unavailable, do nothing); the one write only ever touches `deals.reason`.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import type { StoredObservation } from "./repository";
import { MARKET } from "./config";
import type { PriceIntelligenceSnapshot } from "./snapshot";

type Row = Record<string, unknown>;
const DAY_MS = 86_400_000;

export interface ReconcilableDeal {
  dealId: string;
  status: string;
  updatedAt: string;
  currentPrice: number;
  reason: Record<string, unknown>;
  listingId: string;
  listingTitle: string;
  sellerOriginalPrice: number | null;
  productId: string;
  productName: string;
  productBrand: string | null;
}

/**
 * Products that currently have FRESH stored evidence, newest first — ONE request, two tiny columns, hard-limited in the
 * database (no table scan: it walks the (product_id, observed_at) index range for the evidence window).
 */
export async function loadRecentlyObservedProductIds(now: Date, limit: number): Promise<string[] | null> {
  try {
    const since = new Date(now.getTime() - MARKET.RRP_FRESH_DAYS * DAY_MS).toISOString();
    const { data, error } = await supabaseAdmin.from("market_price_observations").select("product_id, observed_at").not("product_id", "is", null).gte("observed_at", since).order("observed_at", { ascending: false }).limit(limit);

    if (error) return null;

    return [...new Set(((data ?? []) as Row[]).map((row) => row.product_id).filter((id): id is string => typeof id === "string"))];
  } catch {
    return null;
  }
}

const DEAL_SELECT = "id, status, updated_at, current_price, reason, listing:listings!inner ( id, title, original_price, product:products!inner ( id, name, brand ) )";

/**
 * Active deals of the given canonical products (ONE request, hard `limit` in the database). `missingSnapshotOnly`
 * narrows it query-side to deals with NO `reason.priceIntelligence` yet, so the maintenance pass never loads deals that
 * already have one; the inline bridge omits it because a fresh observation can also make an existing snapshot stale.
 */
export async function loadReconcilableDeals(options: { limit: number; productIds: readonly string[]; missingSnapshotOnly?: boolean }): Promise<ReconcilableDeal[] | null> {
  if (options.productIds.length === 0) return [];

  try {
    let query = supabaseAdmin.from("deals").select(DEAL_SELECT).eq("status", "active").in("listing.product_id", [...options.productIds]);

    if (options.missingSnapshotOnly) {
      query = query.is("reason->priceIntelligence", null);
    }

    const { data, error } = await query.order("updated_at", { ascending: false }).limit(options.limit);

    if (error) return null;

    const out: ReconcilableDeal[] = [];

    for (const row of (data ?? []) as unknown as Row[]) {
      const listing = row.listing as Row | null;
      const product = listing?.product as Row | null | undefined;

      if (!listing || !product) continue;

      out.push({
        dealId: String(row.id),
        status: String(row.status),
        updatedAt: String(row.updated_at),
        currentPrice: Number(row.current_price),
        reason: row.reason && typeof row.reason === "object" ? (row.reason as Record<string, unknown>) : {},
        listingId: String(listing.id),
        listingTitle: String(listing.title),
        sellerOriginalPrice: listing.original_price === null || listing.original_price === undefined ? null : Number(listing.original_price),
        productId: String(product.id),
        productName: String(product.name),
        productBrand: typeof product.brand === "string" ? product.brand : null,
      });
    }

    return out;
  } catch {
    return null;
  }
}

function toStored(row: Row): StoredObservation {
  return {
    id: Number(row.id),
    queryKey: String(row.query_key),
    productId: typeof row.product_id === "string" ? row.product_id : null,
    listingId: typeof row.listing_id === "string" ? row.listing_id : null,
    merchantName: String(row.merchant_name),
    hostname: String(row.hostname),
    sourceType: row.source_type as StoredObservation["sourceType"],
    productTitle: typeof row.product_title === "string" ? row.product_title : null,
    price: Number(row.price),
    url: String(row.url),
    availability: (row.availability as StoredObservation["availability"]) ?? "unknown",
    identityConfidence: row.identity_confidence as StoredObservation["identityConfidence"],
    variantSafety: row.variant_safety as StoredObservation["variantSafety"],
    observedAt: String(row.observed_at),
    isOfficialRrp: row.is_official_rrp === true,
    evidenceSource: String(row.evidence_source ?? "retail_acquisition"),
    expiresAt: String(row.expires_at ?? ""),
  };
}

/** Fresh observations attributed to exactly these products — ONE request, hard-limited in the database. */
export async function loadObservationsForProducts(productIds: readonly string[], now: Date, limit: number): Promise<StoredObservation[] | null> {
  if (productIds.length === 0) return [];

  try {
    const since = new Date(now.getTime() - MARKET.RRP_FRESH_DAYS * DAY_MS).toISOString();
    const { data, error } = await supabaseAdmin.from("market_price_observations").select("*").in("product_id", [...productIds]).gte("observed_at", since).order("observed_at", { ascending: false }).limit(limit);

    if (error) return null;

    return ((data ?? []) as Row[]).map(toStored);
  } catch {
    return null;
  }
}

/**
 * Stores the snapshot on an ACTIVE deal by merging it into `reason` — nothing else changes (status, score, prices,
 * expiry untouched; a non-active deal is never matched). Conditional on the `updated_at` that was read, so a concurrent
 * write by the Shopee pipeline is never overwritten: zero rows updated = someone else won, skip (ONE request).
 */
export async function writeDealSnapshot(deal: Pick<ReconcilableDeal, "dealId" | "updatedAt" | "reason">, snapshot: PriceIntelligenceSnapshot): Promise<"written" | "conflict" | "error"> {
  try {
    const { data, error } = await supabaseAdmin
      .from("deals")
      .update({ reason: { ...deal.reason, priceIntelligence: snapshot } })
      .eq("id", deal.dealId)
      .eq("status", "active")
      .eq("updated_at", deal.updatedAt)
      .select("id");

    if (error) return "error";

    return (data ?? []).length > 0 ? "written" : "conflict";
  } catch {
    return "error";
  }
}
