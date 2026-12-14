import { BASELINE, WINDOWS } from "../policies/thresholds";

const DAY_MS = 86_400_000;

export interface WindowComparison {
  recent: number;
  prior: number;
  /** Percent change recent vs prior; null when the sample is too small to compare honestly. */
  pctChange: number | null;
  sufficient: boolean;
  direction: "rising" | "declining" | "flat" | "insufficient";
}

/** Counts timestamps in [now-days, now) and [now-2*days, now-days). */
export function countWindows(timestamps: readonly string[], now: Date, days: number): { recent: number; prior: number } {
  const end = now.getTime();
  const mid = end - days * DAY_MS;
  const start = end - 2 * days * DAY_MS;
  let recent = 0;
  let prior = 0;

  for (const iso of timestamps) {
    const t = Date.parse(iso);

    if (t >= mid && t <= end) recent += 1;
    else if (t >= start && t < mid) prior += 1;
  }

  return { recent, prior };
}

/** recent vs prior with explicit insufficiency: a tiny sample never produces a percentage. */
export function compareWindows(recent: number, prior: number): WindowComparison {
  const sufficient = prior >= BASELINE.MIN_PRIOR && recent + prior >= BASELINE.MIN_TOTAL;

  if (!sufficient) return { recent, prior, pctChange: null, sufficient: false, direction: "insufficient" };

  const pctChange = Math.round(((recent - prior) / prior) * 100);
  const rising = recent >= prior * BASELINE.RISE_RATIO && recent - prior >= BASELINE.MIN_ABS_RISE;
  const declining = recent <= prior * BASELINE.DECLINE_RATIO;

  return { recent, prior, pctChange, sufficient: true, direction: rising ? "rising" : declining ? "declining" : "flat" };
}

export interface WindowSet {
  d7: number;
  d30: number;
  d90: number;
}

/** Click totals for the standard 7 / 30 / 90 day windows. */
export function windowTotals(timestamps: readonly string[], now: Date): WindowSet {
  const end = now.getTime();
  const within = (days: number) => timestamps.filter((iso) => {
    const t = Date.parse(iso);

    return t >= end - days * DAY_MS && t <= end;
  }).length;

  return { d7: within(WINDOWS.SHORT_DAYS), d30: within(WINDOWS.MEDIUM_DAYS), d90: within(WINDOWS.LONG_DAYS) };
}
