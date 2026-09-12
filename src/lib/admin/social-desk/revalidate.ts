/**
 * Daily Social Deal Desk — kit-open revalidation ("FINAL SOCIAL DESK
 * PRE-LAUNCH HARDENING"). Reloads the CURRENT persisted state for a
 * candidate the instant staff selects "Prepare Post" — never trusts the
 * carousel DTO loaded earlier, which may be minutes/hours stale by the
 * time a candidate is actually opened.
 *
 * Persisted Cheapskit facts ONLY — this module never fetches Shopee or a
 * retailer website itself (that remains exclusively the existing
 * browser-capture / watcher architecture). Freshness is classified with
 * the EXISTING Product Freshness rules (src/lib/admin/monitoring/freshness-rules.ts)
 * — no second freshness system.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";
import { classifyDbError } from "@/lib/db/schema-capability";
import {
  classifyListingFreshness,
  classifyListingSourceKind,
  type ListingFreshnessStatus,
} from "@/lib/admin/monitoring/freshness-rules";
import { defaultSocialEligibilityPolicy } from "@/social/eligibility";
import type { DealStatus } from "@/deals/types";

export interface SocialDeskDealStatus {
  productName: string;
  currentPrice: number;
  previousPrice: number | null;
  savingsAmount: number | null;
  discountPercent: number | null;
  destinationUrl: string;
  lastSeenAt: string | null;
  freshnessStatus: ListingFreshnessStatus;
  freshnessAgeMs: number | null;
  isSourceShopee: boolean;
  marketplaceName: string;
}

export type SocialDeskRevalidationResult =
  | { status: "ok"; deal: SocialDeskDealStatus; postingBlocked: boolean; postingBlockedReason: string | null }
  | { status: "invalid"; reason: string }
  | { status: "error"; message: string };

interface RevalidateRow {
  deal_id: string;
  product_id: string;
  destination_url: string | null;
}

interface DealRow {
  status: DealStatus;
  starts_at: string;
  expires_at: string | null;
  current_price: number | string;
  reference_price: number | string | null;
  savings_amount: number | string | null;
  discount_percent: number | string | null;
  listing_id: string;
}

interface ListingRow {
  is_active: boolean;
  last_seen_at: string | null;
  marketplace_id: string;
  marketplace: { name: string; slug: string } | null;
}

interface ProductRow {
  status: string;
  name: string;
}

function toNumber(value: number | string | null): number | null {
  return value === null ? null : Number(value);
}

/** task section 5/6: Shopee needing a fresh browser capture blocks posting outright; a website retailer merely STALE is a warning, only VERY_STALE blocks. */
function determinePostingBlock(isSourceShopee: boolean, freshnessStatus: ListingFreshnessStatus): { blocked: boolean; reason: string | null } {
  if (isSourceShopee) {
    if (freshnessStatus === "MANUAL_REFRESH_REQUIRED") {
      return { blocked: true, reason: "Refresh Shopee price before posting" };
    }

    return { blocked: false, reason: null };
  }

  if (freshnessStatus === "VERY_STALE") {
    return { blocked: true, reason: "Price needs rechecking before posting" };
  }

  return { blocked: false, reason: null };
}

/**
 * The one entry point "Prepare Post" calls before returning usable
 * captions/copy actions. Never throws — a genuine DB failure resolves to
 * `{status:"error"}`, distinct from `{status:"invalid"}` (a real,
 * confirmed no-longer-recommended deal) so the UI never conflates "we
 * couldn't check" with "we checked and it's gone."
 */
export async function revalidateSocialDeskCandidate(campaignId: string, now: Date = new Date()): Promise<SocialDeskRevalidationResult> {
  try {
    const { data: rows, error: rowsError } = await supabaseAdmin
      .from("social_posts")
      .select("deal_id, product_id, destination_url")
      .eq("campaign_id", campaignId)
      .limit(1);

    if (rowsError) {
      console.error("[social-desk] revalidation row lookup failed:", rowsError.message);

      return { status: "error", message: "Could not check this deal's current status." };
    }

    const representative = (rows as RevalidateRow[] | null)?.[0];

    if (!representative || !representative.deal_id || !representative.product_id) {
      return { status: "invalid", reason: "This candidate no longer has a resolvable deal." };
    }

    const [dealResult, productResult] = await Promise.all([
      supabaseAdmin
        .from("deals")
        .select("status, starts_at, expires_at, current_price, reference_price, savings_amount, discount_percent, listing_id")
        .eq("id", representative.deal_id)
        .maybeSingle(),
      supabaseAdmin.from("products").select("status, name").eq("id", representative.product_id).maybeSingle(),
    ]);

    if (dealResult.error || productResult.error) {
      console.error("[social-desk] revalidation deal/product lookup failed:", dealResult.error?.message ?? productResult.error?.message);

      return { status: "error", message: "Could not check this deal's current status." };
    }

    const deal = dealResult.data as DealRow | null;
    const product = productResult.data as ProductRow | null;

    if (!deal) {
      return { status: "invalid", reason: "Deal no longer recommended" };
    }

    if (!product || product.status !== "active") {
      return { status: "invalid", reason: "Deal no longer recommended" };
    }

    const eligibility = defaultSocialEligibilityPolicy({ status: deal.status, startsAt: deal.starts_at, expiresAt: deal.expires_at, score: 0 }, now);

    if (!eligibility.eligible) {
      return { status: "invalid", reason: "Deal no longer recommended" };
    }

    const { data: listingData, error: listingError } = await supabaseAdmin
      .from("listings")
      .select("is_active, last_seen_at, marketplace_id, marketplace:marketplaces ( name, slug )")
      .eq("id", deal.listing_id)
      .maybeSingle();

    if (listingError) {
      console.error("[social-desk] revalidation listing lookup failed:", listingError.message);

      return { status: "error", message: "Could not check this deal's current status." };
    }

    const listing = listingData as unknown as ListingRow | null;

    if (!listing || !listing.is_active) {
      return { status: "invalid", reason: "Deal no longer recommended" };
    }

    // Destination safety (task section 8): the stored destination_url is
    // always the PRODUCT PAGE (src/social/destination.ts), which already
    // shows whichever listing is currently best — never a hardcoded
    // per-listing URL that could go stale on its own. The one thing that
    // actually invalidates it is the PRODUCT having no active listing left
    // at all (nothing to send staff to).
    const { count: activeListingCount, error: activeListingError } = await supabaseAdmin
      .from("listings")
      .select("id", { count: "exact", head: true })
      .eq("product_id", representative.product_id)
      .eq("is_active", true);

    if (activeListingError) {
      console.error("[social-desk] revalidation active-listing count failed:", activeListingError.message);

      return { status: "error", message: "Could not check this deal's current status." };
    }

    if (!activeListingCount || activeListingCount === 0 || !representative.destination_url) {
      return { status: "invalid", reason: "Deal no longer recommended" };
    }

    const currentPrice = toNumber(deal.current_price) ?? 0;
    const referencePriceRaw = toNumber(deal.reference_price);
    const previousPrice = referencePriceRaw !== null && referencePriceRaw > currentPrice ? referencePriceRaw : null;
    const savingsAmount = previousPrice !== null ? previousPrice - currentPrice : toNumber(deal.savings_amount);
    const discountPercent = previousPrice !== null && previousPrice > 0 ? ((previousPrice - currentPrice) / previousPrice) * 100 : toNumber(deal.discount_percent);

    const marketplaceSlug = listing.marketplace?.slug ?? "";
    const sourceKind = classifyListingSourceKind(marketplaceSlug);
    const isSourceShopee = sourceKind === "shopee";
    const freshness = classifyListingFreshness(listing.last_seen_at, sourceKind, now);
    const { blocked, reason } = determinePostingBlock(isSourceShopee, freshness.status);

    return {
      status: "ok",
      deal: {
        productName: product.name,
        currentPrice,
        previousPrice,
        savingsAmount,
        discountPercent,
        destinationUrl: representative.destination_url,
        lastSeenAt: listing.last_seen_at,
        freshnessStatus: freshness.status,
        freshnessAgeMs: freshness.ageMs,
        isSourceShopee,
        marketplaceName: listing.marketplace?.name ?? "Cheapskit",
      },
      postingBlocked: blocked,
      postingBlockedReason: reason,
    };
  } catch (error) {
    const reason = classifyDbError(error);

    console.error("[social-desk] revalidateSocialDeskCandidate threw unexpectedly:", reason, error);

    return { status: "error", message: "Could not check this deal's current status." };
  }
}
