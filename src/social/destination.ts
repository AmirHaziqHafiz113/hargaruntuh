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
 *
 * Affiliate Click Analytics (task section 5): when `attribution` is given,
 * the product-page URL itself carries `src`/`campaign` — the product page
 * (src/app/(public)/products/[slug]/page.tsx) reads those back and
 * forwards them into every /go link it renders (src/lib/go/build-go-href.ts),
 * so a manually copied/shared social post link still results in a
 * correctly attributed affiliate click, without any platform API
 * publishing integration. `src` here is the raw platform value (e.g. "x",
 * "threads") — final validation/allowlisting happens once, at the actual
 * write boundary (/go/[listingId]/route.ts's sanitizeSource), never here.
 */

import { absoluteUrl } from "@/lib/seo/site-url";

export interface SocialDestinationAttribution {
  src?: string | null;
  campaign?: string | null;
}

export function buildSocialDestinationUrl(productSlug: string, attribution: SocialDestinationAttribution = {}): string {
  const path = `/products/${productSlug}`;

  if (!attribution.src && !attribution.campaign) {
    return absoluteUrl(path);
  }

  const params = new URLSearchParams();

  if (attribution.src) {
    params.set("src", attribution.src);
  }

  if (attribution.campaign) {
    params.set("campaign", attribution.campaign);
  }

  return absoluteUrl(`${path}?${params.toString()}`);
}
