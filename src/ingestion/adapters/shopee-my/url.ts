/**
 * Shopee MY product URL construction.
 *
 * Used only when a ShopeeCatalogItem does not already carry its own
 * productUrl (see normalize.ts) — most real providers should supply one
 * directly, but this exists so a provider that only returns bare
 * itemId/shopId identifiers still produces a working, canonical link.
 */

const SHOPEE_MY_BASE_URL = "https://shopee.com.my";

/**
 * Very loose slugification — Shopee resolves its product URLs from the
 * trailing `i.{shopId}.{itemId}` segment alone, so the human-readable slug
 * text does not need to be exact, only URL-safe.
 */
function slugifyForUrl(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);

  return slug.length > 0 ? slug : "product";
}

export interface ShopeeProductUrlInput {
  shopId: string;
  itemId: string;
  title?: string;
}

/**
 * Builds Shopee's canonical product-page URL pattern:
 * `https://shopee.com.my/{slug}-i.{shopId}.{itemId}`.
 *
 * Throws when shopId or itemId is blank — those are the two pieces Shopee
 * actually needs to resolve the link, so a missing one means this item has
 * no usable product URL at all, and the caller (normalize.ts) should reject
 * the item rather than fabricate a broken one.
 *
 * The constructed string is parsed with `new URL()` before being returned,
 * so a malformed result here is impossible, not merely assumed — this is
 * what makes "URL validation" a real guarantee for a URL this module
 * constructs itself, as opposed to a URL taken as-is from upstream data
 * (which stays the generic engine's validation job — see normalize.ts).
 */
export function buildShopeeProductUrl(input: ShopeeProductUrlInput): string {
  const shopId = input.shopId.trim();
  const itemId = input.itemId.trim();

  if (shopId.length === 0 || itemId.length === 0) {
    throw new Error("Cannot build a Shopee product URL without both shopId and itemId");
  }

  const slug = slugifyForUrl(input.title ?? "");
  const url = `${SHOPEE_MY_BASE_URL}/${slug}-i.${shopId}.${itemId}`;

  // Throws (a defensive backstop only) if the template above ever produced
  // something malformed.
  new URL(url);

  return url;
}
