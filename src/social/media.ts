/**
 * Pure image-resolution logic for a social post candidate. No database, no
 * network, no image generation/cropping/re-upload of any kind — only a
 * deterministic pick among image URLs Cheapskit already has stored.
 */

import { dedupeImageUrls } from "@/lib/products/selection";

/**
 * Deterministic, ordered, deduplicated image candidate list for a social
 * post — task priority order:
 *   1. the canonical PRODUCT image
 *   2. the CURRENT listing's image — the listing the deal being posted about
 *      actually belongs to, never a different listing selectPrimaryListing
 *      (src/lib/products/selection.ts) might otherwise pick for the product
 *      PAGE (a different, page-level concern this social candidate has no
 *      need for)
 *   3. every OTHER listing's image for the same product, deterministically
 *      ordered (deal-by-deal, this list is built with listingId ascending
 *      by the caller — see src/social/service.ts)
 *
 * Reuses dedupeImageUrls (the exact same null-filtering/de-duplication
 * src/lib/products/selection.ts's own selectProductImageCandidates already
 * relies on) rather than reimplementing it — this function mirrors that
 * one's priority ordering for the social context specifically, since a
 * social post's "current listing" is a different, narrower concept than
 * that function's page-level "primary listing" (ranked by score/price
 * across every listing, not by which deal is actually being posted about).
 *
 * An empty result means no usable image exists anywhere in this product's
 * chain — the caller (src/social/service.ts) must NOT create a text-only
 * automatic candidate in that case (task: "Do not create a normal
 * automatic social post as text-only when a usable product image exists"
 * — and, symmetrically, never publish one when it does not).
 */
export function resolveSocialImageCandidates(
  productImageUrl: string | null,
  currentListingImageUrl: string | null,
  otherListingImageUrls: ReadonlyArray<string | null>
): string[] {
  return dedupeImageUrls([productImageUrl, currentListingImageUrl, ...otherListingImageUrls]);
}
