/**
 * Pure image-resolution logic for a social post candidate. No database.
 */

/** The listing's own image, falling back to the product's — same fallback order as src/lib/deals/public-deals.ts's HomepageDeal mapping. Null when neither exists; a post is still valid without an image (text-only). */
export function resolveSocialImageUrl(listingImageUrl: string | null, productImageUrl: string | null): string | null {
  return listingImageUrl ?? productImageUrl;
}
