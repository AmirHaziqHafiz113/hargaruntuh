/**
 * Shopee product identity extraction from a URL — a deliberate, DOCUMENTED
 * duplication of the same three patterns src/shopee/resolve-link.ts already
 * implements server-side. This extension is a separate, unbundled runtime
 * (plain browser JS, no access to the Next.js app's src/ tree), so the
 * patterns are ported here rather than imported. Keep the two in sync by
 * hand if either changes:
 *   - src/shopee/resolve-link.ts (`ITEM_SHOP_PATH_PATTERN`, `OPAANLP_PATH_PATTERN`, `extractFromQueryParams`)
 *   - tools/shopee-capture-extension/src/identity.js (this file)
 *
 * This module has ONE job for the extension: confirm that the Shopee page
 * the admin's browser actually landed on resolves to the SAME shopId/itemId
 * the capture session expects (task section 5: "Product identity must
 * match — this is critical"). It never talks to the network, never reads
 * cookies/storage, and never guesses an id from anything other than the
 * URL's own structure.
 */

const ITEM_SHOP_PATH_PATTERN = /-i\.(\d+)\.(\d+)(?:\/|$)/;
const OPAANLP_PATH_PATTERN = /^\/opaanlp\/(\d+)\/(\d+)\/?$/;
const NUMERIC_ID_PATTERN = /^\d+$/;

function normalizeKey(key) {
  return key.toLowerCase().replace(/_/g, "");
}

function extractFromPath(url) {
  const canonicalMatch = ITEM_SHOP_PATH_PATTERN.exec(url.pathname);

  if (canonicalMatch) {
    return { shopId: canonicalMatch[1], itemId: canonicalMatch[2] };
  }

  const opaanlpMatch = OPAANLP_PATH_PATTERN.exec(url.pathname);

  if (opaanlpMatch) {
    return { shopId: opaanlpMatch[1], itemId: opaanlpMatch[2] };
  }

  return null;
}

function extractFromQueryParams(url) {
  let itemId = null;
  let shopId = null;

  for (const [key, value] of url.searchParams) {
    const normalized = normalizeKey(key);

    if (normalized === "itemid" && NUMERIC_ID_PATTERN.test(value)) {
      itemId = value;
    } else if (normalized === "shopid" && NUMERIC_ID_PATTERN.test(value)) {
      shopId = value;
    }
  }

  return itemId && shopId ? { shopId, itemId } : null;
}

/**
 * Extracts {shopId, itemId} from a Shopee page URL (the SAME
 * `-i.{shopId}.{itemId}` / `/opaanlp/{shopId}/{itemId}` / `itemid`+`shopid`
 * query-parameter patterns resolve-link.ts already supports server-side).
 * Returns null when none match — never invented from arbitrary numbers
 * elsewhere in the URL.
 *
 * Deliberately does NOT include resolve-link.ts's "nested destination URL"
 * strategy 3: by the time this runs, the browser has ALREADY followed every
 * redirect and settled on a real, rendered page — there is no wrapper page
 * left to unwrap.
 */
export function extractShopeeIdentityFromUrl(href) {
  let url;

  try {
    url = new URL(href);
  } catch {
    return null;
  }

  return extractFromPath(url) ?? extractFromQueryParams(url);
}
