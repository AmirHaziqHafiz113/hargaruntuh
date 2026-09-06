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
 */

import { fetchWithBoundedRedirects, type BoundedFetchResult } from "./http";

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

/** Shopee's canonical product-URL pattern: `...-i.{shopId}.{itemId}` (see src/ingestion/adapters/shopee-my/url.ts's own construction of the same pattern). */
const ITEM_SHOP_PATTERN = /-i\.(\d+)\.(\d+)(?:[/?#]|$)/;

export type ResolveShopeeLinkResult =
  | { status: "INVALID_URL" }
  | { status: "NOT_SHOPEE" }
  | { status: "RESOLUTION_FAILED"; reason: string }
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

  let finalHost: string;

  try {
    finalHost = new URL(result.finalUrl).hostname.toLowerCase();
  } catch {
    return { status: "RESOLUTION_FAILED", reason: "Final URL was not parseable" };
  }

  if (!SHOPEE_PRODUCT_HOSTNAMES.has(finalHost)) {
    return { status: "NOT_SHOPEE" };
  }

  const match = ITEM_SHOP_PATTERN.exec(result.finalUrl);

  if (!match) {
    return {
      status: "RESOLUTION_FAILED",
      reason: "Could not identify a Shopee item/shop id in the resolved product URL",
    };
  }

  const [, shopId, itemId] = match;

  return { status: "ok", finalUrl: result.finalUrl, shopId, itemId, html: result.html };
}
