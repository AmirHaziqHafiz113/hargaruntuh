/**
 * Presentation-only view of a listing's price history for the product page's
 * chronological table. No database, no clock.
 *
 * This computes NO analytics number — no all-time low/high, no savings, no
 * percentage. Every such figure must come from `calculatePriceAnalytics`
 * (src/pricing/analytics.ts) run against the FULL, uncapped observation
 * list. The row-collapsing rule here only decides which raw rows are
 * redundant to show in a list, mirroring (without importing internals from)
 * that module's own "collapse consecutive duplicates" rule.
 */

import type { RawPriceObservation } from "@/pricing/types";

/** Display rows beyond this many (most recent first) are not rendered. Analytics is still computed from the full, uncapped series — see buildPriceHistoryRows. */
const MAX_DISPLAYED_HISTORY_ROWS = 60;

export interface PriceHistoryRow {
  observedAt: string;
  price: number;
  /** vs. the previous row shown, oldest-first. Negative = drop, positive = increase. Null for the first recorded row, which has nothing to compare against. */
  changeAmount: number | null;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Chronological display rows, NEWEST FIRST, with consecutive duplicate
 * prices collapsed to one row and capped to the most recent
 * `MAX_DISPLAYED_HISTORY_ROWS`. The caller must still run
 * `calculatePriceAnalytics` on the original, uncapped `observations` — never
 * on this capped, display-only result.
 */
export function buildPriceHistoryRows(
  observations: RawPriceObservation[]
): PriceHistoryRow[] {
  const chronological = [...observations].sort((a, b) => {
    const byTime = Date.parse(a.observedAt) - Date.parse(b.observedAt);

    return byTime !== 0 ? byTime : a.id - b.id;
  });

  const collapsed: Array<{ price: number; observedAt: string }> = [];

  for (const observation of chronological) {
    const last = collapsed[collapsed.length - 1];

    if (last === undefined || last.price !== observation.price) {
      collapsed.push({ price: observation.price, observedAt: observation.observedAt });
    }
  }

  const rows: PriceHistoryRow[] = collapsed.map((state, index) => ({
    observedAt: state.observedAt,
    price: state.price,
    changeAmount:
      index === 0 ? null : round2(state.price - collapsed[index - 1].price),
  }));

  return rows.reverse().slice(0, MAX_DISPLAYED_HISTORY_ROWS);
}
