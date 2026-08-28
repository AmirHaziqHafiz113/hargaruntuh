/**
 * Public surface of the Shopee MY adapter — what the registry
 * (src/ingestion/registry.ts) and tests should import. Internal modules
 * (normalize.ts, price.ts, category-map.ts, url.ts) are also directly
 * importable for focused unit tests, but this is the intended entry point.
 */

export { SHOPEE_MY_SOURCE_SLUG, createShopeeMyAdapter, createShopeeMyAdapterFromEnv } from "./adapter";
export { mapShopeeCategoryToSlug } from "./category-map";
export { checkShopeeMyConfiguration } from "./configuration";
export { mapShopeeItemToListing } from "./normalize";
export { parseMyrAmount, parseOptionalMyrAmount } from "./price";
export type {
  ShopeeCatalogItem,
  ShopeeCatalogProvider,
  ShopeeDiscoverQuery,
  ShopeeProductRef,
} from "./types";
export { buildShopeeProductUrl } from "./url";
