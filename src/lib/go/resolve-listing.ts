/**
 * Server-only resolution of a listing id into a safe affiliate-redirect
 * target, for /go/[listingId].
 *
 * Uses `supabaseAdmin` — this is a trusted, server-side lookup that is never
 * exposed to the browser directly. `supabaseAdmin` bypasses RLS entirely, so
 * every predicate the public policies would otherwise enforce (active
 * listing, active-and-within-window deal) is re-applied explicitly here.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import { parseSafeRedirectUrl } from "./sanitize";

export interface RedirectTarget {
  listingId: string;
  marketplaceId: string;
  /** Already validated, http(s)-only — safe to redirect to as-is. */
  destinationUrl: URL;
  /** The listing's currently active deal, if any. Null when it has none. */
  dealId: string | null;
  /** Denormalized onto the click row (0027_affiliate_click_analytics.sql) — resolved here since this query already loads the listing row; never a second query. */
  productId: string;
}

interface ListingRow {
  id: string;
  marketplace_id: string;
  product_id: string;
  affiliate_url: string | null;
  product_url: string;
  is_active: boolean;
  marketplace: { id: string } | null;
}

/**
 * Resolves a listing id to a safe redirect target, or null when it cannot be
 * redirected to for ANY reason (doesn't exist, inactive, marketplace
 * missing, or no usable destination URL). The caller must treat null
 * uniformly as "not found" — the reasons are deliberately not distinguished,
 * so a probing request can't learn which part of a listing id was wrong.
 */
export async function resolveRedirectTarget(
  listingId: string
): Promise<RedirectTarget | null> {
  const { data, error } = await supabaseAdmin
    .from("listings")
    .select(
      "id, marketplace_id, product_id, affiliate_url, product_url, is_active, marketplace:marketplaces ( id )"
    )
    .eq("id", listingId)
    .maybeSingle();

  if (error) {
    console.error("[go] listing lookup failed:", error.message);

    return null;
  }

  if (!data) {
    return null;
  }

  const listing = data as unknown as ListingRow;

  // `marketplace_id` is a NOT NULL foreign key, so a missing marketplace
  // should be impossible — checked anyway rather than trusted blindly, the
  // same defense-in-depth already used for public reads (see
  // src/lib/deals/public-deals.ts).
  if (!listing.is_active || !listing.marketplace) {
    return null;
  }

  // Prefer affiliate_url when it exists AND is safe to redirect to;
  // product_url is the fallback that lets fixtures/current development work
  // before any real affiliate URL exists (see src/ingestion — nothing writes
  // affiliate_url today).
  const destinationUrl =
    parseSafeRedirectUrl(listing.affiliate_url) ??
    parseSafeRedirectUrl(listing.product_url);

  if (!destinationUrl) {
    return null;
  }

  return {
    listingId: listing.id,
    marketplaceId: listing.marketplace_id,
    destinationUrl,
    dealId: await resolveActiveDealId(listing.id),
    productId: listing.product_id,
  };
}

/**
 * The listing's currently active deal id, or null.
 *
 * Mirrors the exact public "is this deal live" predicate from the RLS policy
 * on `deals` by hand (status = 'active' AND starts_at <= now() AND
 * (expires_at IS NULL OR expires_at > now()) — see "Public read active
 * deals" in supabase/migrations/0002_platform_foundation.sql), since
 * `supabaseAdmin` bypasses RLS entirely and this must never record a
 * candidate/expired/rejected/hidden deal id.
 *
 * `deals_one_active_per_listing` (same migration) guarantees at most one row
 * can match `status = 'active'` for a given listing, so `.maybeSingle()` is
 * safe here without an explicit ORDER BY/LIMIT.
 *
 * Never blocks the redirect: a lookup failure degrades to `dealId: null`
 * rather than refusing to resolve the listing at all.
 */
async function resolveActiveDealId(listingId: string): Promise<string | null> {
  const now = new Date().toISOString();

  const { data, error } = await supabaseAdmin
    .from("deals")
    .select("id")
    .eq("listing_id", listingId)
    .eq("status", "active")
    .lte("starts_at", now)
    .or(`expires_at.is.null,expires_at.gt.${now}`)
    .maybeSingle();

  if (error) {
    console.error("[go] active deal lookup failed:", error.message);

    return null;
  }

  return (data as { id: string } | null)?.id ?? null;
}
