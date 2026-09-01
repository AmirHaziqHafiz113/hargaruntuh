/**
 * Discovery-specific URL handling. Reuses Phase 1's root-URL safety
 * (src/lib/net/url-safety.ts's normalizeRootUrl, also used by
 * src/operations/retailers/url.ts) as the ONE URL validator for every
 * candidate URL encountered during discovery — it already rejects
 * everything this task asks for (non-http(s) schemes including
 * mailto:/tel:/javascript:/data:, embedded credentials, localhost/
 * loopback/private-IP literals) and already strips fragments and
 * normalizes casing/default ports. This module adds only what Phase 1 did
 * not need: resolving a possibly-relative href against a base page, and
 * deciding whether a candidate URL is in scope for a given retailer.
 *
 * IMPORTANT residual gap (task item 9): normalizeRootUrl only ever inspects
 * the URL LITERAL — it cannot know what IP a hostname will actually resolve
 * to at fetch time. A public hostname can still resolve to a private
 * address (DNS rebinding, or a misconfigured retailer DNS record), and the
 * Cloudflare Workers `fetch()` this project runs on exposes no pre-connect
 * DNS/IP hook to verify that before the request goes out — see fetch.ts's
 * own doc for exactly what protection IS applied instead (per-hop hostname
 * re-validation on every redirect, so at minimum a redirect chain can never
 * walk somewhere the literal check would have rejected up front).
 */

import { normalizeRootUrl } from "@/lib/net/url-safety";

export type NormalizeCandidateUrlResult =
  | { ok: true; value: { href: string; hostname: string; pathname: string } }
  | { ok: false; reason: string };

/**
 * Resolves `href` (absolute or relative — e.g. an `<a href>` or sitemap
 * `<loc>` value) against `baseUrl`, then validates/normalizes it exactly
 * like a Phase 1 root URL submission. A relative href that resolves to a
 * disallowed target (a different scheme, an internal IP literal reachable
 * only via a relative link, ...) is rejected the same as an absolute one —
 * relative resolution never bypasses any check.
 */
export function normalizeCandidateUrl(href: string, baseUrl: string): NormalizeCandidateUrlResult {
  let resolved: string;

  try {
    resolved = new URL(href, baseUrl).href;
  } catch {
    return { ok: false, reason: "Malformed URL" };
  }

  const normalized = normalizeRootUrl(resolved);

  if (!normalized.ok) {
    return { ok: false, reason: normalized.reason };
  }

  let pathname: string;

  try {
    pathname = new URL(normalized.value.href).pathname;
  } catch {
    return { ok: false, reason: "Malformed URL" };
  }

  return { ok: true, value: { href: normalized.value.href, hostname: normalized.value.hostname, pathname } };
}

function bareHost(hostname: string): string {
  return hostname.startsWith("www.") ? hostname.slice(4) : hostname;
}

/**
 * Whether `candidateHostname` is within the retailer's configured scope:
 * the exact configured hostname, its `www.`/bare twin, or a genuine
 * subdomain of it (e.g. `shop.harveynorman.com.my` is in scope for
 * `www.harveynorman.com.my`; `harveynorman.com.my.evil.example` is not —
 * `endsWith` is checked against the DOT-prefixed suffix specifically to
 * prevent that kind of lookalike match). An entirely different domain
 * (even one the retailer also happens to own) is out of scope for Phase 2 —
 * onboarding it is a separate "Add Retailer" action, not something
 * discovery expands into on its own.
 */
export function isWithinSourceScope(candidateHostname: string, sourceHostname: string): boolean {
  const candidate = bareHost(candidateHostname);
  const source = bareHost(sourceHostname);

  return candidate === source || candidate.endsWith(`.${source}`);
}

/**
 * GENERIC retailer root-PATH scope — same-hostname alone is insufficient
 * for a global retailer that hosts many locale/region sections under one
 * domain (e.g. asus.com serving /my/, /fr/, /africa-fr/, /us/, ... all on
 * `www.asus.com`). When the admin onboards a retailer at a MEANINGFUL root
 * path (`https://www.asus.com/my/`), discovery/Scout candidates must stay
 * within that path subtree — a sibling locale section is not "the same
 * retailer's website" for this source's purposes, even though it shares a
 * hostname.
 *
 * Deliberately generic — no retailer-specific locale-code list, no
 * semantic understanding of what a "region" segment looks like. Purely:
 * does the candidate path literally live under the configured root path.
 *
 * `rootPathname === "/"` (or empty, e.g. a bare origin) means the entire
 * hostname is in scope — this is the common case (Senheng-style
 * `https://www.senheng.com.my/`) and must behave exactly as before.
 */
export function isWithinSourceRootPath(candidatePathname: string, rootPathname: string): boolean {
  const basePath = rootPathname.replace(/\/+$/, "");

  if (basePath.length === 0) {
    return true;
  }

  return candidatePathname === basePath || candidatePathname.startsWith(`${basePath}/`);
}

const NON_PAGE_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".gif",
  ".webp",
  ".svg",
  ".ico",
  ".css",
  ".js",
  ".mjs",
  ".json",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".mp4",
  ".webm",
  ".mp3",
  ".pdf",
  ".zip",
]);

/**
 * True for a URL whose path clearly points at a static asset rather than a
 * page — these are never persisted as `discovered_pages` candidates (they
 * are neither a product/category/sale page nor a sitemap). Sitemap `<loc>`
 * entries are effectively never assets in practice, but the same filter is
 * applied uniformly rather than trusting the source to only ever list real
 * pages.
 */
export function isLikelyNonPageResource(pathname: string): boolean {
  const lower = pathname.toLowerCase();
  const dotIndex = lower.lastIndexOf(".");

  if (dotIndex === -1) {
    return false;
  }

  return NON_PAGE_EXTENSIONS.has(lower.slice(dotIndex));
}
