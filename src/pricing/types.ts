/**
 * Shared contracts for the price analytics module.
 *
 * Pure types only — no database, no network. Safe to import anywhere, though
 * the module's data access (repository.ts, service.ts) is server-only.
 */

/** How to locate one listing, independent of its database id. */
export interface ListingIdentity {
  marketplaceSlug: string;
  externalProductId: string;
  /** Defaults to `DEFAULT_VARIANT_ID` ("default") at the call site, not here. */
  externalVariantId: string;
}

/** One raw `price_history` row, as read from the database. */
export interface RawPriceObservation {
  id: number;
  price: number;
  observedAt: string;
}

/**
 * One entry in the normalized chronological price series: a run of one or
 * more consecutive raw observations sharing the same price, collapsed to a
 * single state. `observedAt` is the timestamp of the FIRST raw observation
 * that established this state.
 */
export interface PriceState {
  price: number;
  observedAt: string;
}

/**
 * Historical price analytics for one listing.
 *
 * All prices are plain MYR numbers — formatting (currency symbols, thousands
 * separators) is a UI concern and does not belong here.
 *
 * Field semantics, spelled out because several are easy to conflate:
 *
 * - `observations`: the number of RAW `price_history` rows read for this
 *   listing, duplicates included.
 * - `distinctPrices`: the number of UNIQUE price VALUES that have ever been
 *   recorded, as a set — order and repetition don't count. `899 -> 649 -> 899`
 *   has 2 distinct prices (899 and 649), even though 899 occurs twice.
 * - `priceChanges`: the number of TRANSITIONS in the normalized chronological
 *   series (`states.length - 1`). `899 -> 649 -> 899` has 2 price changes.
 *   These two numbers usually move together but are not the same thing: a
 *   price bouncing between the same two values repeatedly keeps
 *   `distinctPrices` at 2 while `priceChanges` keeps climbing.
 *
 * `currentPrice` is always `listings.current_price` — the canonical value —
 * never inferred solely from history. `historyMatchesCurrent` says whether the
 * latest normalized history state agrees with it; see repository.ts / service.ts
 * for why the two can diverge, and note this module never writes to correct a
 * mismatch, it only reports one.
 */
export interface PriceAnalytics {
  listingId: string;
  currentPrice: number;
  /** The price state immediately before the latest one. Null below 2 states. */
  previousPrice: number | null;
  allTimeLow: number;
  allTimeHigh: number;
  /** The price of the very first recorded state. */
  firstRecordedPrice: number;
  observations: number;
  distinctPrices: number;
  priceChanges: number;
  /** `previousPrice - currentPrice`. Positive = drop, negative = increase. Null without a previous price. */
  savingsVsPrevious: number | null;
  /** `((currentPrice - previousPrice) / previousPrice) * 100`. Negative = drop, positive = increase. */
  changePercentVsPrevious: number | null;
  /** `currentPrice - allTimeLow`. Zero at the all-time low. */
  amountAboveAllTimeLow: number;
  /** `amountAboveAllTimeLow / allTimeLow * 100`. Zero-safe: 0 when allTimeLow is 0. */
  percentAboveAllTimeLow: number;
  /** `currentPrice <= allTimeLow`. */
  isAllTimeLow: boolean;
  /**
   * Did this exact numerical current price occur at an EARLIER state, before
   * the latest one? Distinguishes "new historical low" (false) from "back to
   * a historical low" (true) — see analytics.ts.
   */
  hasPreviouslyReachedCurrentPrice: boolean;
  firstObservedAt: string | null;
  latestObservedAt: string | null;
  /**
   * Whether the latest normalized history state's price equals the canonical
   * `currentPrice`. False is a reportable inconsistency, not an error — this
   * module never rewrites the database to force agreement.
   */
  historyMatchesCurrent: boolean;
}
