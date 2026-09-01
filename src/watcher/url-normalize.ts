/**
 * Strips dynamic tracking query parameters from an already-validated,
 * already-normalized URL (task item 5: "Avoid dynamic: ads, timestamps,
 * CSRF, tracking parameters, DOM ordering"). Pure — no database, no
 * network.
 *
 * Root-cause context: a real production watch page's product links
 * commonly carry per-render tracking parameters (utm_*, fbclid, gclid,
 * cache-busting timestamps, session ids, ...) that change on every single
 * fetch even though the underlying product/page content is identical.
 * Without stripping these, the SAME product URL hashes differently on
 * every check, which both (a) makes the page-level fingerprint "changed"
 * forever even though nothing meaningful changed, and (b) makes the
 * "already known" URL dedup in watch-page-repository.ts miss a URL it has
 * genuinely already seen, moments after the FIRST time is registered.
 *
 * Deliberately a small, explicit denylist of known tracking parameter
 * names/prefixes — never a broad "keep only some known-good params"
 * allowlist, which risks silently dropping a genuine identity-bearing
 * param (e.g. `?variant=blue`, `?sku=123`) a retailer might use.
 */

const TRACKING_PARAM_PREFIXES = ["utm_", "mc_"];

const TRACKING_PARAM_NAMES = new Set([
  "fbclid",
  "gclid",
  "gclsrc",
  "msclkid",
  "igshid",
  "ref",
  "referrer",
  "source",
  "campaign_id",
  "sid",
  "sessionid",
  "session_id",
  "_t",
  "cb",
  "cachebust",
  "timestamp",
]);

function isTrackingParam(name: string): boolean {
  const lower = name.toLowerCase();

  return TRACKING_PARAM_NAMES.has(lower) || TRACKING_PARAM_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

/**
 * Returns `url` unchanged (as given) if it is malformed — callers only
 * ever pass a URL that already passed normalizeCandidateUrl, so this is a
 * defensive fallback, never the expected path.
 */
export function stripTrackingQueryParams(url: string): string {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return url;
  }

  const kept: Array<[string, string]> = [];

  for (const [key, value] of parsed.searchParams) {
    if (!isTrackingParam(key)) {
      kept.push([key, value]);
    }
  }

  // Rebuilt sorted by key so two URLs whose only difference is PARAMETER
  // ORDER (some sites emit query params in a randomized/session-dependent
  // order) still normalize identically — same "never let incidental
  // ordering cause a false change" principle as sorting the product-link
  // array itself before fingerprinting.
  kept.sort(([a], [b]) => a.localeCompare(b));

  parsed.search = "";

  for (const [key, value] of kept) {
    parsed.searchParams.append(key, value);
  }

  return parsed.href;
}
