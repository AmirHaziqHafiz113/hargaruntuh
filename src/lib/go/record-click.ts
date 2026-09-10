/**
 * Records one outbound affiliate click, for /go/[listingId].
 *
 * Server-only, via `supabaseAdmin` — the public policy on `affiliate_clicks`
 * grants no browser write access at all (see
 * supabase/migrations/0002_platform_foundation.sql), so this is the only way
 * a click row can ever be written.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

export interface AffiliateClickInput {
  listingId: string;
  marketplaceId: string;
  dealId: string | null;
  placement: string | null;
  campaign: string | null;
  referrer: string | null;
  /** 0027_affiliate_click_analytics.sql additions — all nullable, all optional so every EXISTING caller/test continues to compile unchanged. */
  productId?: string | null;
  source?: string | null;
  deviceType?: string | null;
  countryCode?: string | null;
  /** src/lib/go/visitor-hash.ts's daily-rotating, non-reversible hash — NEVER a raw IP. Null when unavailable. */
  visitorHash?: string | null;
}

/**
 * Never throws — the shopping redirect this supports must never be blocked
 * by an analytics failure (see the /go/[listingId] route). A failure is
 * logged server-side only, never surfaced to the caller.
 *
 * No RAW IP address, no persistent cookie, no stable user identifier —
 * matches the table's own privacy contract (see the `affiliate_clicks`
 * table comment, updated by 0027_affiliate_click_analytics.sql).
 * `visitorHash` is a short-lived, daily-rotating, non-reversible hash, not
 * a raw identifier — see src/lib/go/visitor-hash.ts's own doc. Every
 * string field here must already be sanitized/validated by the caller
 * (src/lib/go/sanitize.ts, device.ts, country.ts) before reaching here;
 * this function trusts them as given.
 */
export async function recordAffiliateClick(input: AffiliateClickInput): Promise<void> {
  const { error } = await supabaseAdmin.from("affiliate_clicks").insert({
    listing_id: input.listingId,
    marketplace_id: input.marketplaceId,
    deal_id: input.dealId,
    placement: input.placement,
    campaign: input.campaign,
    referrer: input.referrer,
    product_id: input.productId ?? null,
    source: input.source ?? null,
    device_type: input.deviceType ?? null,
    country_code: input.countryCode ?? null,
    visitor_hash: input.visitorHash ?? null,
  });

  if (error) {
    console.error("[go] affiliate click insert failed:", error.message);
  }
}
