/**
 * Shopee Malaysia affiliate redirect URL builder.
 *
 *   https://s.shopee.com.my/an_redir?origin_link=<encoded product URL>&affiliate_id=<id>[&sub_id=<value>]
 *
 * This is the plain affiliate redirect format (verified outside this repo:
 * clicks through it show up in the Shopee Affiliate report). It is NOT the
 * Shopee Affiliate Open API (signed GraphQL) — that provider remains
 * unfinished and is not used here.
 *
 * Pure: no network, no database, no server-only imports, so it is safe to use
 * from adapters and pure-logic modules. Never logs anything; callers must not
 * log the affiliate id either.
 */

export const SHOPEE_AFFILIATE_REDIRECT_BASE = "https://s.shopee.com.my/an_redir";

/** Stable sub_id for affiliate URLs Cheapskit generates for Apify-discovered listings. */
export const APIFY_DISCOVERY_SUB_ID = "apify-discovery";

/** Only genuine Shopee Malaysia product pages may be wrapped: anything else would turn the redirect into a generic link wrapper. */
const SHOPEE_MY_PRODUCT_HOSTNAMES: ReadonlySet<string> = new Set(["shopee.com.my", "www.shopee.com.my"]);

export interface ShopeeAffiliateUrlInput {
  productUrl: string;
  affiliateId: string;
  /** Optional attribution tag; omitted from the URL entirely when absent/blank. */
  subId?: string | null;
}

/**
 * Builds the affiliate redirect URL, or returns null (never throws) when the
 * affiliate id is blank or the product URL is not a valid Shopee Malaysia
 * http(s) URL. Encoding is done by URLSearchParams — the product URL is never
 * concatenated into the query string by hand.
 */
export function buildShopeeAffiliateUrl(input: ShopeeAffiliateUrlInput): string | null {
  const affiliateId = typeof input.affiliateId === "string" ? input.affiliateId.trim() : "";

  if (affiliateId.length === 0 || typeof input.productUrl !== "string") {
    return null;
  }

  let product: URL;

  try {
    product = new URL(input.productUrl.trim());
  } catch {
    return null;
  }

  if ((product.protocol !== "https:" && product.protocol !== "http:") || !SHOPEE_MY_PRODUCT_HOSTNAMES.has(product.hostname.toLowerCase())) {
    return null;
  }

  product.protocol = "https:";
  product.hash = "";

  const redirect = new URL(SHOPEE_AFFILIATE_REDIRECT_BASE);

  redirect.searchParams.set("origin_link", product.toString());
  redirect.searchParams.set("affiliate_id", affiliateId);

  const subId = typeof input.subId === "string" ? input.subId.trim() : "";

  if (subId.length > 0) {
    redirect.searchParams.set("sub_id", subId);
  }

  return redirect.toString();
}

interface ShopeeAffiliateEnv {
  SHOPEE_AFFILIATE_ID?: string;
  [key: string]: string | undefined;
}

/**
 * The configured affiliate id (env SHOPEE_AFFILIATE_ID), or undefined when
 * unset/blank. Deliberately separate from SHOPEE_AFFILIATE_APP_ID, which is
 * the Open API app credential, not this redirect identifier.
 */
export function getShopeeAffiliateId(env: ShopeeAffiliateEnv = process.env): string | undefined {
  const trimmed = env.SHOPEE_AFFILIATE_ID?.trim();

  return trimmed ? trimmed : undefined;
}
