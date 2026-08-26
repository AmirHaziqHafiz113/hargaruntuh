/**
 * Adapter for the local development fixture feed.
 *
 * Its only job is translation: raw fixture shape -> `NormalizedListing`. It does
 * no validation of its own — rules like "price must not be negative" belong to
 * the engine (src/ingestion/validation.ts), and duplicating them here would let
 * the two drift apart.
 *
 * No filesystem, no network, no API. `load()` returns in-code data.
 */

import type { LocalFixtureItem } from "../fixtures/local-fixture";
import {
  fixtureScenarioItems,
  type FixtureScenario,
} from "../fixtures/scenarios";
import type { IngestionAdapter, NormalizedListing } from "../types";

/** Must match the `data_sources.slug` seeded by migration 0003. */
export const LOCAL_FIXTURE_SOURCE_SLUG = "local-fixture";

/**
 * Maps one raw fixture item.
 *
 * Values are passed through untouched, including the deliberately invalid ones:
 * a negative price or a malformed URL travels onward and is rejected by the
 * engine, which is exactly what the invalid fixtures are there to exercise.
 */
function normalizeFixtureItem(raw: unknown): NormalizedListing {
  if (raw === null || typeof raw !== "object") {
    throw new Error("Fixture item must be an object");
  }

  const item = raw as LocalFixtureItem;

  if (item.shop === undefined || item.price === undefined || item.links === undefined) {
    throw new Error("Fixture item is missing shop, price or links");
  }

  return {
    marketplaceSlug: item.marketplace,
    externalProductId: item.productId,
    // Left undefined when the source has no variant: the engine normalizes it
    // to DEFAULT_VARIANT_ID rather than the adapter guessing.
    externalVariantId: item.variantId,
    title: item.name,

    externalMerchantId: item.shop.id,
    merchantName: item.shop.name,
    merchantStoreUrl: item.shop.url,
    merchantIsOfficial: item.shop.official,

    brand: item.brand,
    categorySlug: item.category,
    description: item.blurb,

    currentPrice: item.price.current,
    originalPrice: item.price.was,
    currency: item.price.currency,
    productUrl: item.links.product,
    affiliateUrl: item.links.affiliate,
    imageUrl: item.links.image,
    stockStatus: item.stock,
    rating: item.ratings?.average,
    reviewCount: item.ratings?.count,
  };
}

/**
 * Builds an adapter over one fixture scenario.
 *
 * Every scenario uses the same `sourceSlug`, so all runs attach to the same
 * `data_sources` row and the same listing identities — a scenario changes the
 * values a listing carries, never which listing it is.
 */
export function createLocalFixtureAdapter(
  scenario: FixtureScenario = "baseline"
): IngestionAdapter {
  const items: LocalFixtureItem[] = fixtureScenarioItems[scenario];

  return {
    sourceSlug: LOCAL_FIXTURE_SOURCE_SLUG,

    async load(): Promise<unknown[]> {
      // A fresh array, so a run can never mutate the fixture module state.
      return [...items];
    },

    normalize(raw: unknown): NormalizedListing {
      return normalizeFixtureItem(raw);
    },
  };
}
