/**
 * Resolves a Shopee affiliate link to its canonical product identity.
 *
 * The URL the admin pastes is the MONETIZATION URL and is never altered —
 * this module only follows redirects to find out where it leads and what
 * item it identifies; the original string is returned verbatim by the
 * caller (analyze.ts), never reconstructed from parsed pieces.
 *
 * Plain HTTP only (src/shopee/http.ts) — no CAPTCHA bypass, no browser
 * stealth, no anti-bot circumvention, no cookie farming, no proxy rotation.
 *
 * -----------------------------------------------------------------------------
 * Identity extraction — multiple safe patterns, never a guess
 * -----------------------------------------------------------------------------
 * A real production Shopee affiliate link does not always land on the
 * canonical `-i.{shopId}.{itemId}` path directly — Shopee's own redirect
 * chain can land on an intermediate page (a "universal link" / app-decision
 * page) that carries the real destination as a query parameter instead of
 * in its own path. `extractShopeeIdentity` below tries, in order:
 *
 *   1. a PATH pattern — the canonical `-i.{shopId}.{itemId}` marker, the
 *      `/opaanlp/{shopId}/{itemId}` path shape, or `/product/{shopId}/{itemId}`
 *      (all three confirmed from real production redirects/captures) —
 *      checked against the pathname only, never the full href, so a
 *      numeric-looking substring sitting inside an unrelated query value
 *      can never produce a false match;
 *   2. explicit numeric `itemid`/`shopid` QUERY parameters (any of the
 *      itemid/item_id/itemId case/underscore variants Shopee's own pages
 *      use), each individually validated as digits-only — never a bare
 *      number pulled from a title or an arbitrary path segment;
 *   3. a NESTED destination URL — a query parameter (url/link/redirect/
 *      target/destination/dest/next/deeplink/u, any case) whose value,
 *      once safely percent-decoded, is itself an absolute URL on a
 *      recognised Shopee product hostname — the same two checks above are
 *      then applied to THAT decoded URL, one level deep only (never
 *      recursed further, never followed with another network request).
 *
 * Every step only ever reads a hostname/pathname/query name or a decoded
 * URL string already in hand — no additional fetch, no guessing a number
 * out of free text.
 */

import { fetchWithBoundedRedirects, type BoundedFetchResult, type RedirectHopTrace } from "./http";

/**
 * Recognised Shopee storefront domains a resolved link may legitimately end
 * on. Deliberately does NOT include shortlink domains (s.shopee.com.my,
 * shp.ee, sp.sg) — those are legitimate STARTING points (the admin may
 * paste a shortlink directly) but the whole point of following redirects is
 * to confirm the link actually leads to a real Shopee product page, not
 * stop at the shortener.
 */
const SHOPEE_PRODUCT_HOSTNAMES = new Set([
  "shopee.com.my",
  "www.shopee.com.my",
  "shopee.sg",
  "www.shopee.sg",
  "shopee.co.id",
  "www.shopee.co.id",
  "shopee.ph",
  "www.shopee.ph",
  "shopee.vn",
  "www.shopee.vn",
  "shopee.co.th",
  "www.shopee.co.th",
  "shopee.tw",
  "www.shopee.tw",
]);

function isRecognisedShopeeHostname(hostname: string): boolean {
  return SHOPEE_PRODUCT_HOSTNAMES.has(hostname.toLowerCase());
}

/** Shopee's canonical product-path pattern: `...-i.{shopId}.{itemId}` (see src/ingestion/adapters/shopee-my/url.ts's own construction of the same pattern). Matched against `pathname` only. */
const ITEM_SHOP_PATH_PATTERN = /-i\.(\d+)\.(\d+)(?:\/|$)/;

/**
 * A real production Shopee affiliate redirect (confirmed from a live
 * failure) can also land on a path-only product identity shape with no
 * `-i.` marker at all: an exact `opaanlp` segment followed by two
 * digits-only path segments (shopId then itemId), e.g.
 * `/opaanlp/1782513713/42534045317`. Anchored to the START of the
 * pathname and requiring the literal `opaanlp` segment specifically —
 * never a generic "two numeric path segments" rule, so an unrelated path
 * like `/random/1782513713/42534045317` is never mistaken for an identity.
 * An optional trailing slash is tolerated; query parameters are never
 * consulted for this shape.
 */
const OPAANLP_PATH_PATTERN = /^\/opaanlp\/(\d+)\/(\d+)\/?$/;

/**
 * Server-side parity fix: the browser extension
 * (tools/shopee-capture-extension/src/identity.js) has recognised this
 * shape since a real production capture landed on it, but this server
 * resolver was deliberately left without it pending an explicit decision —
 * this is that decision. Anchored to the whole pathname and requiring the
 * literal "product" segment specifically — never a generic "two numeric
 * path segments" rule, so `/random/{digits}/{digits}` is never mistaken
 * for this shape. An optional trailing slash is tolerated.
 */
const PRODUCT_PATH_PATTERN = /^\/product\/(\d+)\/(\d+)\/?$/;

/** Digits only — never a decimal, never a value with surrounding text. */
const NUMERIC_ID_PATTERN = /^\d+$/;

/** Normalizes a query key for matching: lowercase, underscores stripped — so `itemid`, `item_id`, `itemId`, `ItemID` all compare equal. */
function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/_/g, "");
}

const ITEM_ID_KEYS = new Set(["itemid"]);
const SHOP_ID_KEYS = new Set(["shopid"]);

/** Query parameter names that may carry a nested destination URL — an intermediate Shopee redirect/app-link page's own way of encoding "where this really goes". Checked case-insensitively. */
const NESTED_URL_KEYS = new Set(["url", "link", "redirect", "redirecturl", "target", "destination", "dest", "next", "deeplink", "u"]);

export interface ShopeeIdentity {
  shopId: string;
  itemId: string;
}

/** Strategy 2: explicit numeric itemid/shopid query parameters. */
function extractFromQueryParams(url: URL): ShopeeIdentity | null {
  let itemId: string | null = null;
  let shopId: string | null = null;

  for (const [key, value] of url.searchParams) {
    const normalized = normalizeKey(key);

    if (ITEM_ID_KEYS.has(normalized) && NUMERIC_ID_PATTERN.test(value)) {
      itemId = value;
    } else if (SHOP_ID_KEYS.has(normalized) && NUMERIC_ID_PATTERN.test(value)) {
      shopId = value;
    }
  }

  return itemId && shopId ? { shopId, itemId } : null;
}

/** Strategy 1: the canonical `-i.{shopId}.{itemId}` path segment, or the `/opaanlp/{shopId}/{itemId}` path shape. Both matched against `pathname` only. */
function extractFromPath(url: URL): ShopeeIdentity | null {
  const canonicalMatch = ITEM_SHOP_PATH_PATTERN.exec(url.pathname);

  if (canonicalMatch) {
    const [, shopId, itemId] = canonicalMatch;

    return { shopId, itemId };
  }

  const opaanlpMatch = OPAANLP_PATH_PATTERN.exec(url.pathname);

  if (opaanlpMatch) {
    const [, shopId, itemId] = opaanlpMatch;

    return { shopId, itemId };
  }

  const productMatch = PRODUCT_PATH_PATTERN.exec(url.pathname);

  if (productMatch) {
    const [, shopId, itemId] = productMatch;

    return { shopId, itemId };
  }

  return null;
}

/** Strategies 1+2 together, against one URL. */
function extractDirect(url: URL): ShopeeIdentity | null {
  return extractFromPath(url) ?? extractFromQueryParams(url);
}

/**
 * Strategy 3: a nested destination URL carried in a query parameter — safely
 * percent-decoded, parsed, and required to point at a recognised Shopee
 * hostname before its path/query are ever inspected. Exactly one level of
 * nesting; the decoded URL is never fetched, never used to look for a
 * FURTHER nested parameter.
 */
function extractFromNestedUrl(url: URL): ShopeeIdentity | null {
  for (const [key, rawValue] of url.searchParams) {
    if (!NESTED_URL_KEYS.has(normalizeKey(key))) {
      continue;
    }

    let decoded: string;

    try {
      decoded = decodeURIComponent(rawValue);
    } catch {
      continue;
    }

    let nested: URL;

    try {
      nested = new URL(decoded);
    } catch {
      continue;
    }

    if (nested.protocol !== "https:" || !isRecognisedShopeeHostname(nested.hostname)) {
      continue;
    }

    const identity = extractDirect(nested);

    if (identity) {
      return identity;
    }
  }

  return null;
}

function extractShopeeIdentity(url: URL): ShopeeIdentity | null {
  return extractDirect(url) ?? extractFromNestedUrl(url);
}

/**
 * Parses `{shopId, itemId}` directly from a URL string already known to be
 * a FINAL, rendered Shopee page — never a redirector. Used when the
 * server's own redirect-following could not resolve identity
 * (`IDENTITY_UNRESOLVED`, e.g. an affiliate link that lands on a category
 * page with tracking-only query state) but a browser capture
 * (tools/shopee-capture-extension/) reached a real product page and
 * reported its own final URL — this independently RE-parses that URL
 * server-side rather than ever trusting the extension's claimed identity
 * outright (see analyze-captured.ts's own trust-boundary doc).
 *
 * Deliberately excludes strategy 3 (a redirector page's own "nested
 * destination URL" trick) — by construction this is only ever called on an
 * ALREADY-final page a real browser actually rendered, never a wrapper.
 */
export function parseShopeeProductIdentityFromUrl(rawUrl: string): ShopeeIdentity | null {
  let url: URL;

  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }

  if (url.protocol !== "https:" || !isRecognisedShopeeHostname(url.hostname)) {
    return null;
  }

  return extractDirect(url);
}

/** Safe, redacted description of why identity extraction failed — hostname/pathname/query-parameter NAMES only, never a value (that is exactly where affiliate tracking tokens and any nested-URL payload live). */
export interface ShopeeResolutionDiagnostic {
  resolvedHost: string;
  resolvedPathPattern: string;
  availableQueryKeys: string[];
}

function toDiagnostic(trace: RedirectHopTrace): ShopeeResolutionDiagnostic {
  return { resolvedHost: trace.hostname, resolvedPathPattern: trace.pathname, availableQueryKeys: trace.queryKeys };
}

export type ResolveShopeeLinkResult =
  | { status: "INVALID_URL" }
  | { status: "NOT_SHOPEE" }
  | { status: "RESOLUTION_FAILED"; reason: string; diagnostic?: ShopeeResolutionDiagnostic }
  /**
   * The link resolved successfully to a REAL, recognised Shopee page — this
   * is not a broken/unusable link — but that page's own URL carries no
   * identifiable product identity (e.g. a category/landing page an
   * affiliate redirect can legitimately land on, carrying only tracking
   * query state). NOT the same as RESOLUTION_FAILED: the caller
   * (analyze.ts) maps this to BROWSER_RESOLUTION_REQUIRED — an admin can
   * still recover this via browser capture, discovering the real product
   * identity from Shopee's own client-rendered SPA flow.
   */
  | { status: "IDENTITY_UNRESOLVED"; diagnostic: ShopeeResolutionDiagnostic }
  | { status: "ok"; finalUrl: string; shopId: string; itemId: string; html: string };

export interface ResolveShopeeLinkOptions {
  fetcher?: (url: string) => Promise<BoundedFetchResult>;
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);

    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export async function resolveShopeeAffiliateLink(
  affiliateUrl: string,
  options: ResolveShopeeLinkOptions = {}
): Promise<ResolveShopeeLinkResult> {
  const trimmed = affiliateUrl.trim();

  if (trimmed.length === 0 || !isValidHttpUrl(trimmed)) {
    return { status: "INVALID_URL" };
  }

  let asHttps: URL;

  try {
    asHttps = new URL(trimmed);
  } catch {
    return { status: "INVALID_URL" };
  }

  if (asHttps.protocol !== "https:") {
    return { status: "RESOLUTION_FAILED", reason: "Only https links are accepted" };
  }

  const fetcher = options.fetcher ?? fetchWithBoundedRedirects;
  const result = await fetcher(asHttps.toString());

  if (!result.ok) {
    return { status: "RESOLUTION_FAILED", reason: result.reason };
  }

  let finalUrlObject: URL;

  try {
    finalUrlObject = new URL(result.finalUrl);
  } catch {
    return { status: "RESOLUTION_FAILED", reason: "Final URL was not parseable" };
  }

  if (!isRecognisedShopeeHostname(finalUrlObject.hostname)) {
    return { status: "NOT_SHOPEE" };
  }

  const identity = extractShopeeIdentity(finalUrlObject);

  if (!identity) {
    const lastHop = result.hops[result.hops.length - 1] ?? {
      hostname: finalUrlObject.hostname,
      pathname: finalUrlObject.pathname,
      queryKeys: [...finalUrlObject.searchParams.keys()],
    };

    return { status: "IDENTITY_UNRESOLVED", diagnostic: toDiagnostic(lastHop) };
  }

  return { status: "ok", finalUrl: result.finalUrl, shopId: identity.shopId, itemId: identity.itemId, html: result.html };
}
