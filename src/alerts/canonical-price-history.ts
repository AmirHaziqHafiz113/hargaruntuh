/**
 * Pure canonical-PRODUCT price-history reconstruction. No database.
 *
 * -----------------------------------------------------------------------------
 * Why this exists — the bug this module fixes
 * -----------------------------------------------------------------------------
 * A canonical Cheapskit product can have several marketplace listings at
 * different prices. Evaluating a PRODUCT-level `any_price_drop`/
 * `new_all_time_low` alert against a single listing's own price_history (the
 * original, incorrect approach) silently mixes concepts: a listing that
 * ISN'T the product's cheapest can drop RM10 and would look like "the
 * product dropped", even though the canonical (lowest-across-listings)
 * price never moved. This module builds the actual canonical series instead:
 *
 *   all listing price-history events (chronological, across every listing)
 *     -> at each event, update that ONE listing's latest known price
 *     -> after each update, the canonical product price = min(every
 *        listing's latest known price)
 *     -> emit a new PRODUCT STATE only when that minimum actually changes
 *        (collapsing both "same listing repeats its price" and "a
 *        different, non-cheapest listing's price moves without affecting
 *        the minimum" into "no new state" — both cases correctly produce
 *        no event)
 *
 * -----------------------------------------------------------------------------
 * Inactive listings — the documented MVP rule (do not fabricate history)
 * -----------------------------------------------------------------------------
 * `listings.is_active` only records TODAY's activation state — there is no
 * historical log of when a listing was activated/deactivated. Reconstructing
 * "was this listing truly available to buy from at time T" is therefore not
 * possible without inventing data that was never recorded.
 *
 * The rule this module's CALLER applies (see
 * src/alerts/evaluate-service.ts): only observations from listings that are
 * CURRENTLY marked active are fed into this calculation AT ALL — for the
 * listing's ENTIRE history, not just its current price. A listing that goes
 * inactive stops contributing to the canonical series from that point
 * forward (its future silence is real: no new observations arrive once
 * ingestion stops tracking it), and a delisted listing's historical low is
 * deliberately EXCLUDED from "all-time low" once it is inactive — a
 * shopper cannot buy from a delisted seller, so a price only that seller
 * ever reached is not a price this alert can honestly claim is reachable
 * again. This is a conservative, fail-safe simplification: it can only ever
 * cause this system to UNDER-report a historical low (miss a genuine past
 * record set by a listing that has since gone away), never fabricate one
 * that never happened or claim a price is currently reachable when it
 * is not.
 */

export interface ListingPriceObservation {
  listingId: string;
  price: number;
  observedAt: string;
  /** `price_history.id` — a stable, real anchor for the observation, and the tiebreaker for two observations sharing the same `observedAt`. */
  observationId: number;
}

/** One canonical PRODUCT price state — emitted only when the cross-listing minimum actually changes. */
export interface ProductPriceState {
  price: number;
  /** The specific listing observation whose arrival caused the canonical minimum to reach this value — never fabricated, always a real (listingId, observationId) pair from the input. This is the idempotency anchor a product-level price_alert_events row uses (see 0014_price_alerts.sql's price_alert_events_dedupe_idx). */
  causedBy: { listingId: string; observationId: number };
}

function toChronological(observations: readonly ListingPriceObservation[]): ListingPriceObservation[] {
  return [...observations].sort((a, b) => {
    const byTime = Date.parse(a.observedAt) - Date.parse(b.observedAt);

    return byTime !== 0 ? byTime : a.observationId - b.observationId;
  });
}

/**
 * Builds the canonical product price-state series from every relevant
 * listing's observations, in any order — see the module doc for what
 * "relevant" means (the caller's job) and exactly how a new state is
 * decided. Two observations can never both cause the SAME state (a state
 * is only emitted when the minimum changes), so `causedBy` is unambiguous.
 */
export function deriveCanonicalProductPriceStates(
  observations: readonly ListingPriceObservation[]
): ProductPriceState[] {
  const chronological = toChronological(observations);
  const latestPriceByListing = new Map<string, number>();
  const states: ProductPriceState[] = [];

  for (const observation of chronological) {
    latestPriceByListing.set(observation.listingId, observation.price);

    const currentMin = Math.min(...latestPriceByListing.values());
    const last = states[states.length - 1];

    if (last === undefined || last.price !== currentMin) {
      states.push({ price: currentMin, causedBy: { listingId: observation.listingId, observationId: observation.observationId } });
    }
  }

  return states;
}

export interface ProductPriceStateContext {
  previousDistinctPrice: number | null;
  priorAllTimeLow: number | null;
  /** The observation that caused the CURRENT canonical state — null when the derived history doesn't (yet) agree with the live current price, mirroring src/alerts/price-history-context.ts's identical "cannot trust stale history" rule. */
  currentStateAnchor: { listingId: string; observationId: number } | null;
}

/**
 * Derives the previous-distinct/prior-all-time-low facts
 * src/alerts/evaluation.ts needs, from an already-built canonical series —
 * the product-level equivalent of src/alerts/price-history-context.ts's
 * derivePriceStateContext, with the identical "first state is not a drop
 * or a new low" and "trust nothing when history disagrees with the live
 * price" rules.
 */
export function deriveProductPriceStateContext(
  states: readonly ProductPriceState[],
  liveCurrentPrice: number
): ProductPriceStateContext {
  const currentState = states[states.length - 1];

  if (currentState === undefined || currentState.price !== liveCurrentPrice) {
    return { previousDistinctPrice: null, priorAllTimeLow: null, currentStateAnchor: null };
  }

  const earlierStates = states.slice(0, states.length - 1);

  if (earlierStates.length === 0) {
    return { previousDistinctPrice: null, priorAllTimeLow: null, currentStateAnchor: currentState.causedBy };
  }

  return {
    previousDistinctPrice: earlierStates[earlierStates.length - 1].price,
    priorAllTimeLow: Math.min(...earlierStates.map((state) => state.price)),
    currentStateAnchor: currentState.causedBy,
  };
}
