/**
 * Pure selection of the one listing that represents a product prominently on
 * its page. No database, no clock — the same input always produces the same
 * output.
 */

import type { PublicProductListing } from "./types";

/**
 * Deterministic rule:
 *
 * 1. If any listing has a currently active deal, only those are considered.
 * 2. Among listings with an active deal, the highest deal score wins.
 * 3. Otherwise (no listing has an active deal), the lowest current price wins.
 * 4. Ties at either step break on `listingId` ascending — never on
 *    marketplace, so no marketplace is ever implicitly preferred.
 *
 * Returns null only when there are no listings at all.
 */
export function selectPrimaryListing(
  listings: PublicProductListing[]
): PublicProductListing | null {
  if (listings.length === 0) {
    return null;
  }

  const withActiveDeal = listings.filter((listing) => listing.activeDeal !== null);
  const rankByScore = withActiveDeal.length > 0;
  const candidates = rankByScore ? withActiveDeal : listings;

  const ranked = [...candidates].sort((a, b) => {
    const primaryDiff = rankByScore
      ? (b.activeDeal?.score ?? 0) - (a.activeDeal?.score ?? 0)
      : a.currentPrice - b.currentPrice;

    return primaryDiff !== 0 ? primaryDiff : a.listingId.localeCompare(b.listingId);
  });

  return ranked[0];
}

/**
 * Whether `url` is syntactically usable as an `<img src>` at all — an
 * absolute `http:`/`https:` URL. Deliberately conservative: this rejects a
 * relative path, a bare string, `javascript:`/`data:`-scheme garbage, and
 * anything `new URL()` itself can't parse, but never tries to guess whether
 * a well-formed URL will actually resolve (that's what DealImage's own
 * load-then-retry-then-advance policy is for — a malformed URL is filtered
 * out here so it never even gets a wasted retry cycle; a URL that LOOKS
 * valid but happens to be dead/expired still goes through the normal
 * candidate-advancement path).
 */
export function isUsableImageUrl(url: string): boolean {
  if (url.trim().length === 0) {
    return false;
  }

  try {
    const parsed = new URL(url);

    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Filters nulls, empty/malformed URLs, and removes duplicates, preserving
 * first-occurrence order — the shared building block behind every
 * image-candidate list on the site (selectProductImageCandidates below, and
 * the simpler two-tier list src/lib/deals/public-deals.ts builds per deal
 * row). A candidate that fails isUsableImageUrl is dropped here, before it
 * ever reaches DealImage — it is never attempted, let alone retried.
 */
export function dedupeImageUrls(urls: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const url of urls) {
    if (url && isUsableImageUrl(url) && !seen.has(url)) {
      seen.add(url);
      result.push(url);
    }
  }

  return result;
}

/**
 * Deterministic, ordered, deduplicated image CANDIDATE LIST for a product —
 * shared by every public surface that renders one (deal cards build their
 * own shorter two-tier list — see src/lib/deals/public-deals.ts's own doc —
 * but /products, /search and the product detail hero all render THIS
 * product-level list):
 *
 * 1. The canonical product image.
 * 2. The primary listing's image (selectPrimaryListing above).
 * 3. Every other listing's image, picked deterministically (`listingId`
 *    ascending — same tiebreak convention as selectPrimaryListing) so the
 *    order never varies between renders of the same data.
 *
 * Returning a LIST rather than one winning URL is what lets DealImage
 * (src/components/ui/DealImage.tsx) fall through to the next candidate when
 * one URL is permanently broken (not just transiently failing) — e.g. a
 * dead canonical product image no longer strands a perfectly good listing
 * image behind it. An empty array means no usable image exists at all;
 * callers already render the existing placeholder in that case.
 */
export function selectProductImageCandidates(product: {
  imageUrl: string | null;
  listings: PublicProductListing[];
}): string[] {
  const primary = selectPrimaryListing(product.listings);

  const otherListingImages = product.listings
    .filter((listing) => listing.listingId !== primary?.listingId)
    .sort((a, b) => a.listingId.localeCompare(b.listingId))
    .map((listing) => listing.imageUrl);

  return dedupeImageUrls([product.imageUrl, primary?.imageUrl ?? null, ...otherListingImages]);
}
