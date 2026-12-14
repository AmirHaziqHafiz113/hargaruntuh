import type { StockState } from "@/marketing/types";

/** One retailer's current listing of a product, as stored. `sellerOriginalPrice` is DISPLAY ONLY and is never read by any computation. */
export interface RetailerListingView {
  listingId: string;
  productId: string;
  retailerId: string | null;
  /** Display name (marketplace / merchant). */
  retailerName: string;
  /** Merchant / seller key used when the retailer is not in the registry. */
  merchantKey: string;
  kind: "marketplace" | "direct";
  title: string;
  brand: string | null;
  currentPrice: number;
  sellerOriginalPrice: number | null;
  stock: StockState;
  lastSeenAt: string | null;
  isActive: boolean;
  affiliateUrlPresent: boolean;
  url: string | null;
  /** Whether this retailer's current price may be independent evidence (registry; marketplaces never). */
  evidenceEligible: boolean;
}

export type ListingExclusion = "inactive" | "stale" | "out_of_stock" | "no_price" | "identity_not_matched" | "identity_possible_only" | "not_evidence_eligible" | "same_retailer_group" | "duplicate_retailer";

export interface ClassifiedListing {
  view: RetailerListingView;
  groupId: string;
  identity: "ANCHOR" | "MATCH" | "POSSIBLE_MATCH" | "AMBIGUOUS" | "NO_MATCH";
  /** Why it is excluded from price statistics (null = used). */
  priceExclusion: ListingExclusion | null;
  /** Why it is excluded from independent evidence (null = evidence-grade). */
  evidenceExclusion: ListingExclusion | null;
}
