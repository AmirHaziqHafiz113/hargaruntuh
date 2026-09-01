/**
 * Pure data-shaping for PriceHistoryChart (src/components/products/PriceHistoryChart.tsx)
 * — chronological ordering and duplicate-price collapsing only. No SVG, no
 * React, no coordinate math (that stays in the component, where it's simple
 * linear scaling against the chart's own pixel dimensions).
 *
 * Mirrors src/lib/products/price-history-view.ts's own "collapse
 * consecutive duplicates" convention, reimplemented locally by design
 * rather than imported — see that module's doc for why this codebase treats
 * that rule as a per-display-component convention, not a shared dependency.
 */

import type { RawPriceObservation } from "@/pricing/types";

export interface PriceHistoryChartState {
  price: number;
  observedAt: string;
}

/**
 * Chronological (oldest first), with consecutive duplicate prices collapsed
 * to a single state — `observedAt` is the timestamp of the FIRST observation
 * that established each state. Ties in `observedAt` break on `id` ascending,
 * matching buildPriceHistoryRows' own tiebreak.
 */
export function collapseToChartStates(observations: RawPriceObservation[]): PriceHistoryChartState[] {
  const chronological = [...observations].sort((a, b) => {
    const byTime = Date.parse(a.observedAt) - Date.parse(b.observedAt);

    return byTime !== 0 ? byTime : a.id - b.id;
  });

  const states: PriceHistoryChartState[] = [];

  for (const observation of chronological) {
    const last = states[states.length - 1];

    if (last === undefined || last.price !== observation.price) {
      states.push({ price: observation.price, observedAt: observation.observedAt });
    }
  }

  return states;
}
