/**
 * The real Shopee MY adapter skeleton.
 *
 * Makes NO live network requests: load() only calls whatever
 * ShopeeCatalogProvider it was given (types.ts) — a dependency the caller
 * supplies, never an HTTP client this file owns. Depending on the interface
 * rather than a concrete provider is what lets Cheapskit swap acquisition
 * methods later (official Shopee capability, Shopee Affiliate tooling/feed,
 * an approved third-party provider, ...) without rewriting this adapter or
 * the generic ingestion engine — see the task this shipped under.
 */

import type { IngestionAdapter, NormalizedListing } from "../../types";
import { checkShopeeMyConfiguration } from "./configuration";
import { mapShopeeItemToListing } from "./normalize";
import type { ShopeeCatalogItem, ShopeeCatalogProvider, ShopeeDiscoverQuery } from "./types";

/** Must match the `data_sources.slug` this source will use once its row is added (see supabase/migrations/0011_shopee_my_source.sql, not yet executed). */
export const SHOPEE_MY_SOURCE_SLUG = "shopee-my";

/**
 * Light runtime shape-check before handing a raw item to
 * mapShopeeItemToListing(). `raw` arrives as `unknown` from the generic
 * engine (adapter.normalize(raw: unknown), src/ingestion/types.ts) — a real
 * provider's output is not guaranteed to match ShopeeCatalogItem at runtime
 * just because it's typed that way at compile time. Mirrors
 * local-fixture-adapter.ts's own defensive guard for the same reason.
 */
function assertShopeeCatalogItem(raw: unknown): ShopeeCatalogItem {
  if (raw === null || typeof raw !== "object") {
    throw new Error("Shopee catalog item must be an object");
  }

  const item = raw as Partial<ShopeeCatalogItem>;

  if (
    item.itemId === undefined ||
    item.shopId === undefined ||
    item.title === undefined ||
    item.shopName === undefined ||
    item.currentPrice === undefined
  ) {
    throw new Error(
      "Shopee catalog item is missing one of: itemId, shopId, title, shopName, currentPrice"
    );
  }

  return item as ShopeeCatalogItem;
}

/**
 * Builds a real Shopee MY adapter over an ALREADY CONSTRUCTED
 * ShopeeCatalogProvider. This factory makes no network requests itself and
 * does not decide which provider implementation to use — that decision
 * belongs entirely to the caller. See createShopeeMyAdapterFromEnv below for
 * the registry's own resolution, which today always refuses: no provider
 * implementation ships in this phase.
 */
export function createShopeeMyAdapter(
  provider: ShopeeCatalogProvider,
  query: ShopeeDiscoverQuery = {}
): IngestionAdapter {
  return {
    sourceSlug: SHOPEE_MY_SOURCE_SLUG,

    async load(): Promise<unknown[]> {
      const refs = await provider.discoverProducts(query);

      return provider.fetchProducts(refs);
    },

    normalize(raw: unknown): NormalizedListing {
      return mapShopeeItemToListing(assertShopeeCatalogItem(raw));
    },
  };
}

/**
 * The registry's factory (src/ingestion/registry.ts `createAdapter`) — must
 * match `() => IngestionAdapter` with no arguments, so provider resolution
 * has to happen here rather than being passed in.
 *
 * Always throws today: checkShopeeMyConfiguration() never reports
 * `configured: true` because SHOPEE_MY_PROVIDER is never set, and no real
 * ShopeeCatalogProvider implementation exists yet regardless — Phase 1 ships
 * the contract and domain model only, deliberately not an unofficial
 * scraper or a live integration (see the task this shipped under).
 *
 * This should be UNREACHABLE in practice: getSourceRunnability() /
 * checkSourcePreconditions() (src/ingestion/registry.ts,
 * src/operations/imports/preconditions.ts) already refuse this source
 * before createAdapter() is ever called. The throw here is a defensive
 * backstop only — and, being a thrown Error inside run-source.ts's own
 * try/catch around `runIngestion(registered.createAdapter())`, it is
 * recorded as a safe, typed "internal_error" result rather than crashing
 * anything.
 */
export function createShopeeMyAdapterFromEnv(): IngestionAdapter {
  const readiness = checkShopeeMyConfiguration();

  if (!readiness.configured) {
    throw new Error(`Shopee MY source is not configured (missing: ${readiness.missing.join(", ")})`);
  }

  throw new Error("Shopee MY has no ShopeeCatalogProvider implementation yet — Phase 1 ships the contract only.");
}
