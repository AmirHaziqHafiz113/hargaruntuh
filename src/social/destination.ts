/**
 * Builds the ONE destination URL a social post is ever allowed to point at:
 * a Cheapskit product page. Never a marketplace URL directly — the whole
 * point of routing through Cheapskit first is:
 *
 *   Social post -> Cheapskit -> product intelligence -> /go/[listingId] -> affiliate marketplace
 *
 * Built on src/lib/seo/site-url.ts's absoluteUrl(), the one canonical
 * https://cheapskit.com origin builder used everywhere else on the site —
 * never a workers.dev URL, never www, never anything request-influenced.
 */

import { absoluteUrl } from "@/lib/seo/site-url";

export function buildSocialDestinationUrl(productSlug: string): string {
  return absoluteUrl(`/products/${productSlug}`);
}
