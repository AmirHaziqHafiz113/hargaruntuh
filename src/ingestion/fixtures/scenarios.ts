/**
 * Fixture scenarios.
 *
 * A scenario is a derived view of the baseline fixture feed. The baseline
 * arrays in local-fixture.ts are never mutated: a scenario maps over them and
 * returns new objects for the items it changes, reusing the original object
 * reference for everything else.
 *
 * This module is development scaffolding. It is intentionally NOT re-exported
 * from src/ingestion/index.ts — the production engine has no notion of
 * scenarios, and its result summary must not grow fixture metadata.
 */

import {
  localFixtureInvalidItems,
  localFixtureItems,
  localFixtureValidItems,
  type LocalFixtureItem,
} from "./local-fixture";

export const FIXTURE_SCENARIOS = [
  "baseline",
  "price-change",
  "deal-expiry",
] as const;

export type FixtureScenario = (typeof FIXTURE_SCENARIOS)[number];

export function isFixtureScenario(value: string): value is FixtureScenario {
  return (FIXTURE_SCENARIOS as readonly string[]).includes(value);
}

/** Listing identity, matching the database key and the engine's normalization. */
function identityOf(item: LocalFixtureItem): string {
  return `${item.marketplace}|${item.productId}|${item.variantId ?? "default"}`;
}

interface PriceChangeTarget {
  marketplace: string;
  productId: string;
  variantId: string;
  scenarioPrice: number;
}

/**
 * The six baseline listings whose price moves in the `price-change` scenario:
 * five reductions between 10% and 35%, and one increase.
 *
 * These reference EXISTING baseline listings by identity — nothing new is
 * invented, and marketplace / product id / variant id are never touched, so the
 * scenario updates the same 20 listings rather than creating any.
 *
 * `originalPrice` (the fixture's `price.was`) is deliberately left alone: only
 * `price.current` moves, which is what a real marketplace price change looks
 * like. Every reduced price still sits below its original price.
 *
 * The increase targets the `default` variant of the earbuds pair on purpose —
 * its `black` sibling keeps its baseline price, which proves the scenario
 * resolves variants individually rather than by product.
 */
const PRICE_CHANGE_TARGETS: PriceChangeTarget[] = [
  // Drops.
  {
    marketplace: "shopee",
    productId: "fixture-monitor-002",
    variantId: "default",
    scenarioPrice: 649.0, // from 899.00
  },
  {
    marketplace: "shopee",
    productId: "fixture-airfryer-003",
    variantId: "default",
    scenarioPrice: 149.0, // from 189.00
  },
  {
    marketplace: "lazada",
    productId: "fixture-skincare-006",
    variantId: "default",
    scenarioPrice: 69.9, // from 89.90
  },
  {
    marketplace: "tiktok-shop",
    productId: "fixture-smartwatch-011",
    variantId: "default",
    scenarioPrice: 149.0, // from 199.00
  },
  {
    marketplace: "zalora",
    productId: "fixture-sneakers-014",
    variantId: "default",
    scenarioPrice: 119.0, // from 159.00
  },
  // Increase.
  {
    marketplace: "shopee",
    productId: "fixture-earbuds-001",
    variantId: "default",
    scenarioPrice: 149.0, // from 129.00
  },
];

const baselineByIdentity = new Map(
  localFixtureValidItems.map((item) => [identityOf(item), item])
);

/** Reporting/testing metadata for one changed listing. */
export interface FixturePriceChange {
  marketplaceSlug: string;
  externalProductId: string;
  externalVariantId: string;
  title: string;
  baselinePrice: number;
  scenarioPrice: number;
  direction: "drop" | "increase";
  /** Signed percentage against the baseline price, 2dp. Negative is a drop. */
  changePercent: number;
}

/**
 * Derived from the baseline data rather than hardcoded, so the reported
 * "previous price" cannot drift away from the actual fixture. A target that
 * does not match a baseline listing throws immediately instead of silently
 * doing nothing.
 */
export const priceChangeScenarioChanges: FixturePriceChange[] =
  PRICE_CHANGE_TARGETS.map((target) => {
    const identity = `${target.marketplace}|${target.productId}|${target.variantId}`;
    const baseline = baselineByIdentity.get(identity);

    if (baseline === undefined) {
      throw new Error(
        `Fixture scenario "price-change" targets a listing that is not in the baseline: ${identity}`
      );
    }

    const baselinePrice = baseline.price.current;
    const changePercent = Number(
      (((target.scenarioPrice - baselinePrice) / baselinePrice) * 100).toFixed(2)
    );

    return {
      marketplaceSlug: target.marketplace,
      externalProductId: target.productId,
      externalVariantId: target.variantId,
      title: baseline.name,
      baselinePrice,
      scenarioPrice: target.scenarioPrice,
      direction: target.scenarioPrice < baselinePrice ? "drop" : "increase",
      changePercent,
    };
  });

export const priceChangeScenarioSummary = {
  changedListings: priceChangeScenarioChanges.length,
  drops: priceChangeScenarioChanges.filter((c) => c.direction === "drop").length,
  increases: priceChangeScenarioChanges.filter(
    (c) => c.direction === "increase"
  ).length,
};

const scenarioPriceByIdentity = new Map(
  PRICE_CHANGE_TARGETS.map((target) => [
    `${target.marketplace}|${target.productId}|${target.variantId}`,
    target.scenarioPrice,
  ])
);

/**
 * The 20 valid baseline listings with six prices replaced. Untouched items are
 * passed through by reference; changed ones become new objects, so nothing in
 * local-fixture.ts is modified in place.
 */
const priceChangeValidItems: LocalFixtureItem[] = localFixtureValidItems.map(
  (item) => {
    const scenarioPrice = scenarioPriceByIdentity.get(identityOf(item));

    if (scenarioPrice === undefined) {
      return item;
    }

    return { ...item, price: { ...item.price, current: scenarioPrice } };
  }
);

/** Reporting/testing metadata for one listing restored upward in `deal-expiry`. */
export interface FixtureDealExpiryChange {
  marketplaceSlug: string;
  externalProductId: string;
  externalVariantId: string;
  title: string;
  /** The reduced price the listing held under the `price-change` scenario. */
  priceChangeStatePrice: number;
  /** The restored price under `deal-expiry`. */
  dealExpiryPrice: number;
  direction: "increase";
  /** Signed percentage against the price-change price, 2dp. Always positive here. */
  changePercent: number;
}

/**
 * The five listings `deal-expiry` restores upward — exactly the `price-change`
 * DROPS, taken from `priceChangeScenarioChanges` rather than re-listed by hand
 * so the two scenarios can never drift apart. The lone `price-change` increase
 * (the earbuds listing) is excluded here on purpose: it must stay at its
 * `price-change` price of 149.00, not revert to its baseline 129.00 — reverting
 * it would itself read as a fresh 149 -> 129 drop and contaminate this test.
 *
 * The restored price is the ORIGINAL baseline price for each listing, which is
 * exactly what "priced back up" means here: undoing the `price-change` drop.
 */
export const dealExpiryScenarioChanges: FixtureDealExpiryChange[] =
  priceChangeScenarioChanges
    .filter((change) => change.direction === "drop")
    .map((change) => {
      const priceChangeStatePrice = change.scenarioPrice;
      const dealExpiryPrice = change.baselinePrice;
      const changePercent = Number(
        (
          ((dealExpiryPrice - priceChangeStatePrice) / priceChangeStatePrice) *
          100
        ).toFixed(2)
      );

      return {
        marketplaceSlug: change.marketplaceSlug,
        externalProductId: change.externalProductId,
        externalVariantId: change.externalVariantId,
        title: change.title,
        priceChangeStatePrice,
        dealExpiryPrice,
        direction: "increase",
        changePercent,
      };
    });

export const dealExpiryScenarioSummary = {
  restoredListings: dealExpiryScenarioChanges.length,
  increases: dealExpiryScenarioChanges.length,
};

const dealExpiryPriceByIdentity = new Map(
  dealExpiryScenarioChanges.map((change) => [
    `${change.marketplaceSlug}|${change.externalProductId}|${change.externalVariantId}`,
    change.dealExpiryPrice,
  ])
);

/**
 * Built from `priceChangeValidItems`, NOT from the raw baseline — that is what
 * keeps the earbuds listing at its `price-change` price of 149.00 by default:
 * it is absent from `dealExpiryPriceByIdentity`, so it simply passes through
 * unchanged, already carrying the right price. The five targeted listings
 * become new objects with their restored price; everything else is passed
 * through by reference, so nothing in local-fixture.ts or the price-change
 * derivation is mutated.
 */
const dealExpiryValidItems: LocalFixtureItem[] = priceChangeValidItems.map(
  (item) => {
    const restoredPrice = dealExpiryPriceByIdentity.get(identityOf(item));

    if (restoredPrice === undefined) {
      return item;
    }

    return { ...item, price: { ...item.price, current: restoredPrice } };
  }
);

/**
 * Feeds by scenario. All three carry the same 23 items — the same 20 valid
 * listing identities and the same 3 invalid records — so counters stay
 * comparable across runs.
 */
export const fixtureScenarioItems: Record<FixtureScenario, LocalFixtureItem[]> =
  {
    baseline: localFixtureItems,
    "price-change": [...priceChangeValidItems, ...localFixtureInvalidItems],
    "deal-expiry": [...dealExpiryValidItems, ...localFixtureInvalidItems],
  };
