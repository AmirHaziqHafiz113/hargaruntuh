/**
 * View models for the public product page (/products/[slug]).
 *
 * Pure types only — no database, no network. Safe to import anywhere, though
 * the one module that populates them (public-product.ts) only ever reads
 * through the public/publishable Supabase client, never `supabaseAdmin`.
 */

import type { RawPriceObservation } from "@/pricing/types";

/** A listing's currently active deal, if it has one. Figures are taken as-is from the deal engine — never recalculated here. */
export interface PublicProductActiveDeal {
  dealId: string;
  referencePrice: number;
  savingsAmount: number;
  discountPercent: number;
  score: number;
  detectedAt: string;
}

/** One marketplace listing for a canonical product. Only currently active listings are ever included — see getPublicProductBySlug. */
export interface PublicProductListing {
  listingId: string;
  marketplaceName: string;
  marketplaceSlug: string;
  merchantName: string | null;
  /** Raw marketplace variant id, e.g. "default" or "black". Whether/how to show it is a display concern — see src/lib/products/labels.ts. */
  externalVariantId: string;
  title: string;
  currentPrice: number;
  originalPrice: number | null;
  currency: string;
  imageUrl: string | null;
  rating: number | null;
  reviewCount: number | null;
  stockStatus: string | null;
  /** Null when this listing has no currently active deal. */
  activeDeal: PublicProductActiveDeal | null;
}

export interface PublicProduct {
  id: string;
  slug: string;
  name: string;
  brand: string | null;
  description: string | null;
  imageUrl: string | null;
  categoryName: string | null;
  categorySlug: string | null;
  /** Every currently active listing for this canonical product, across every known marketplace. Empty when nothing is active right now — the page must still render product identity in that case. */
  listings: PublicProductListing[];
}

export type PublicProductResult =
  | { status: "ok"; product: PublicProduct }
  | { status: "not_found" }
  | { status: "error" };

export type PublicPriceHistoryResult =
  | { status: "ok"; observations: RawPriceObservation[] }
  | { status: "error" };
