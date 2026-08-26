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
}

/**
 * Never throws — the shopping redirect this supports must never be blocked
 * by an analytics failure (see the /go/[listingId] route). A failure is
 * logged server-side only, never surfaced to the caller.
 *
 * No IP address, no user agent, no cookies, no user identifier — matches the
 * table's own privacy contract (see the `affiliate_clicks` table comment in
 * supabase/migrations/0002_platform_foundation.sql). `placement`, `campaign`
 * and `referrer` must already be sanitized by the caller
 * (src/lib/go/sanitize.ts) before reaching here; this function trusts them
 * as given.
 */
export async function recordAffiliateClick(input: AffiliateClickInput): Promise<void> {
  const { error } = await supabaseAdmin.from("affiliate_clicks").insert({
    listing_id: input.listingId,
    marketplace_id: input.marketplaceId,
    deal_id: input.dealId,
    placement: input.placement,
    campaign: input.campaign,
    referrer: input.referrer,
  });

  if (error) {
    console.error("[go] affiliate click insert failed:", error.message);
  }
}
