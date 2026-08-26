/**
 * All database access for the price analytics module.
 *
 * Server-only: everything goes through `supabaseAdmin`, which holds the
 * service-role key. Nothing here may be imported from a client component.
 * Read-only — this module never writes.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import type { ListingIdentity, RawPriceObservation } from "./types";

function fail(operation: string, error: unknown): never {
  const message =
    typeof error === "object" && error !== null && "message" in error
      ? String((error as { message?: unknown }).message)
      : String(error);

  throw new Error(`${operation}: ${message}`);
}

/** Numeric columns arrive as JSON numbers, but coerce defensively. */
function toNumber(value: unknown): number {
  return Number(value);
}

export interface ResolvedListing {
  listingId: string;
  currentPrice: number;
}

/**
 * Resolves a listing identity (marketplace slug + external product id +
 * variant id) to its database id and canonical current price.
 *
 * Returns null when the marketplace or the listing does not exist — this is
 * an ordinary "not found", not an error, and the caller decides how to report
 * it (see route.ts).
 */
export async function resolveListing(
  identity: ListingIdentity
): Promise<ResolvedListing | null> {
  const { data: marketplace, error: marketplaceError } = await supabaseAdmin
    .from("marketplaces")
    .select("id")
    .eq("slug", identity.marketplaceSlug)
    .maybeSingle();

  if (marketplaceError) {
    fail("marketplace lookup failed", marketplaceError);
  }

  if (!marketplace) {
    return null;
  }

  const { data: listing, error: listingError } = await supabaseAdmin
    .from("listings")
    .select("id, current_price")
    .eq("marketplace_id", (marketplace as { id: string }).id)
    .eq("external_product_id", identity.externalProductId)
    .eq("external_variant_id", identity.externalVariantId)
    .maybeSingle();

  if (listingError) {
    fail("listing lookup failed", listingError);
  }

  if (!listing) {
    return null;
  }

  const row = listing as { id: string; current_price: number | string };

  return { listingId: row.id, currentPrice: toNumber(row.current_price) };
}

/**
 * The FULL price history for one listing, ordered `observed_at ASC, id ASC`.
 *
 * Unlike the deal engine's bounded recent lookback (src/deals/repository.ts),
 * analytics needs the complete series to compute an accurate all-time
 * low/high and first recorded price, so this is intentionally unbounded.
 *
 * TODO(scale): unbounded per-listing history read. Fine at fixture volumes;
 * revisit (pagination, a materialized low/high, or a lookback window) before
 * production-scale history.
 */
export async function loadFullPriceHistory(
  listingId: string
): Promise<RawPriceObservation[]> {
  const { data, error } = await supabaseAdmin
    .from("price_history")
    .select("id, price, observed_at")
    .eq("listing_id", listingId)
    .order("observed_at", { ascending: true })
    .order("id", { ascending: true });

  if (error) {
    fail("price history load failed", error);
  }

  const rows = (data ?? []) as Array<{
    id: number;
    price: number | string;
    observed_at: string;
  }>;

  return rows.map((row) => ({
    id: row.id,
    price: toNumber(row.price),
    observedAt: row.observed_at,
  }));
}
