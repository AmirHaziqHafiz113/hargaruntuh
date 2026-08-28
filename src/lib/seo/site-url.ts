/**
 * The single source of truth for Cheapskit's canonical production origin.
 *
 * Every metadata/sitemap/robots/JSON-LD helper builds URLs through this
 * module — never from `request.headers.get("host")`, never a
 * `*.workers.dev` origin, never a `www.` variant, and never anything else a
 * client could influence. A fixed constant is deliberate: this is the one
 * canonical hostname Google should ever see for this site, regardless of
 * which Worker/preview URL actually served a given request.
 *
 * Pure — no database, no Next.js request APIs — safe to import from a
 * Server Component, a metadata route (robots.ts/sitemap.ts), or a plain
 * unit test.
 */

export const SITE_URL = "https://cheapskit.com";

/**
 * Builds an absolute, canonical URL for `path`. `path` must be root-relative
 * (start with "/") — this is a programming error, not untrusted input, so it
 * throws rather than silently guessing what was meant.
 */
export function absoluteUrl(path: string): string {
  if (!path.startsWith("/")) {
    throw new Error(`absoluteUrl(path) requires a leading slash, got: ${JSON.stringify(path)}`);
  }

  return `${SITE_URL}${path}`;
}
