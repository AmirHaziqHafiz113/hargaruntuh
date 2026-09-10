/**
 * Builds one `/go/{listingId}` href, optionally carrying `src`/`campaign`
 * attribution forward (task section 5: "Social Campaign Links" — a
 * manually shared social post link to a Cheapskit product page must still
 * result in an attributed /go click, even with no platform API
 * integration at all). Pure string building only — the actual
 * validation/allowlisting of `src` happens server-side in
 * /go/[listingId]/route.ts (src/lib/go/sanitize.ts's sanitizeSource); this
 * function just forwards whatever the product page itself received on its
 * own incoming URL, unvalidated, exactly like `placement` already was
 * before this feature.
 */

export interface GoHrefAttribution {
  src?: string | null;
  campaign?: string | null;
}

export function buildGoHref(listingId: string, placement: string, attribution: GoHrefAttribution = {}): string {
  const params = new URLSearchParams({ placement });

  if (attribution.src) {
    params.set("src", attribution.src);
  }

  if (attribution.campaign) {
    params.set("campaign", attribution.campaign);
  }

  return `/go/${listingId}?${params.toString()}`;
}
