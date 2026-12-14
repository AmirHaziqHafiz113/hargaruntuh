/**
 * Deterministic historical price statistics from price points (the existing `price_history`). Pure: no I/O, no
 * clock (callers pass `now`).
 *
 * Honesty rules (tested): a window statistic is returned ONLY when the window has enough samples on enough
 * distinct days AND the history actually covers enough of the window — otherwise the key is absent, never a
 * number built from too little data. "New low" labels require meaningful history.
 */

import { HISTORY } from "./config";
import type { HistoricalPosition, HistoryQuality, HistoryStats, PricePoint, WindowStat } from "./types";

const DAY_MS = 86_400_000;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 0 ? round2((sorted[mid - 1] + sorted[mid]) / 2) : sorted[mid];
}

const dayKey = (iso: string): string => iso.slice(0, 10);

function windowStat(points: readonly (PricePoint & { ms: number })[], windowDays: number, now: Date): WindowStat | null {
  const since = now.getTime() - windowDays * DAY_MS;
  const inWindow = points.filter((point) => point.ms >= since && point.ms <= now.getTime());

  if (inWindow.length < HISTORY.MIN_WINDOW_SAMPLES) {
    return null;
  }

  const distinctDays = new Set(inWindow.map((point) => dayKey(point.observedAt))).size;

  if (distinctDays < HISTORY.MIN_WINDOW_DISTINCT_DAYS) {
    return null;
  }

  // Coverage: how much of the window the observations actually span (earliest in-window point → now).
  const coveredDays = (now.getTime() - inWindow[0].ms) / DAY_MS;

  if (coveredDays < windowDays * HISTORY.MIN_WINDOW_COVERAGE) {
    return null;
  }

  const prices = inWindow.map((point) => point.price);

  return { windowDays, sampleCount: inWindow.length, distinctDays, median: median(prices), low: Math.min(...prices), high: Math.max(...prices) };
}

export function computeHistoryStats(rawPoints: readonly PricePoint[], currentPrice: number, now: Date): HistoryStats {
  const points = rawPoints
    .filter((point) => Number.isFinite(point.price) && point.price > 0 && Number.isFinite(Date.parse(point.observedAt)))
    .map((point) => ({ ...point, ms: Date.parse(point.observedAt) }))
    .filter((point) => point.ms <= now.getTime() + 60_000)
    .sort((a, b) => a.ms - b.ms);

  const empty: HistoryStats = {
    currentPrice,
    previousObservedPrice: null,
    sampleCount: 0,
    distinctDays: 0,
    spanDays: 0,
    firstSeen: null,
    lastSeen: null,
    windows: {},
    allTimeLow: null,
    allTimeHigh: null,
    previousLow: null,
    pctVsPreviousLow: null,
    pctBelowMedian: {},
    volatilityRatio: null,
    erratic: false,
    quality: "insufficient",
    qualityReasons: ["No price observations."],
    position: "insufficient_history",
    positionWindowDays: null,
  };

  if (points.length === 0) {
    return empty;
  }

  const distinctDays = new Set(points.map((point) => dayKey(point.observedAt))).size;
  const first = points[0];
  const last = points[points.length - 1];
  const spanDays = Math.floor((last.ms - first.ms) / DAY_MS);
  const prices = points.map((point) => point.price);

  const windows: HistoryStats["windows"] = {};

  for (const windowDays of HISTORY.WINDOWS) {
    const stat = windowStat(points, windowDays, now);

    if (stat) {
      windows[windowDays] = stat;
    }
  }

  // The current price "run": trailing observations at the current price. Everything before it is "prior".
  let runStart = points.length;

  while (runStart > 0 && points[runStart - 1].price === currentPrice) {
    runStart -= 1;
  }

  const prior = points.slice(0, runStart);
  const previousLow = prior.length > 0 ? Math.min(...prior.map((point) => point.price)) : null;
  const previousObservedPrice = prior.length > 0 ? prior[prior.length - 1].price : null;

  const pctBelowMedian: HistoryStats["pctBelowMedian"] = {};

  for (const windowDays of [30, 60, 90] as const) {
    const stat = windows[windowDays];

    if (stat) {
      pctBelowMedian[windowDays] = round2(((stat.median - currentPrice) / stat.median) * 100);
    }
  }

  // Quality of the history AS EVIDENCE.
  const stalenessDays = (now.getTime() - last.ms) / DAY_MS;
  const reasons: string[] = [];
  let quality: HistoryQuality;

  if (points.length >= HISTORY.MEANINGFUL_MIN_SAMPLES && distinctDays >= HISTORY.MEANINGFUL_MIN_DISTINCT_DAYS && spanDays >= HISTORY.MEANINGFUL_MIN_SPAN_DAYS) {
    if (stalenessDays > HISTORY.MAX_STALENESS_DAYS) {
      quality = "stale";
      reasons.push(`Last observation is ${Math.floor(stalenessDays)} days old.`);
    } else {
      quality = "meaningful";
    }
  } else if (points.length >= HISTORY.LIMITED_MIN_SAMPLES && distinctDays >= HISTORY.LIMITED_MIN_DISTINCT_DAYS) {
    quality = "limited";
  } else {
    quality = "insufficient";
  }

  if (quality === "limited" || quality === "insufficient") {
    if (points.length < HISTORY.MEANINGFUL_MIN_SAMPLES) reasons.push(`Only ${points.length} observation(s); ${HISTORY.MEANINGFUL_MIN_SAMPLES} needed.`);
    if (distinctDays < HISTORY.MEANINGFUL_MIN_DISTINCT_DAYS) reasons.push(`Only ${distinctDays} distinct day(s); ${HISTORY.MEANINGFUL_MIN_DISTINCT_DAYS} needed.`);
    if (spanDays < HISTORY.MEANINGFUL_MIN_SPAN_DAYS) reasons.push(`History spans ${spanDays} day(s); ${HISTORY.MEANINGFUL_MIN_SPAN_DAYS} needed.`);
  }

  // Volatility over the longest window that has data (else all points).
  const evidenceWindow = windows[90] ?? windows[60] ?? windows[30] ?? null;
  const volatilityRatio = evidenceWindow ? round2((evidenceWindow.high - evidenceWindow.low) / evidenceWindow.median) : null;
  const erratic = volatilityRatio !== null && volatilityRatio > HISTORY.ERRATIC_RANGE_RATIO;

  // Position label, from the longest available window — and only with meaningful history for "new low" claims.
  const positionWindow = windows[90] ?? windows[60] ?? windows[30] ?? null;
  let position: HistoricalPosition = "insufficient_history";
  const positionWindowDays = positionWindow?.windowDays ?? null;

  if (positionWindow && quality !== "insufficient") {
    const since = now.getTime() - positionWindow.windowDays * DAY_MS;
    const priorInWindow = prior.filter((point) => point.ms >= since);
    const priorWindowLow = priorInWindow.length > 0 ? Math.min(...priorInWindow.map((point) => point.price)) : null;
    const meaningful = quality === "meaningful";

    if (meaningful && previousLow !== null && currentPrice < previousLow) {
      position = "new_historical_low";
    } else if (meaningful && priorWindowLow !== null && currentPrice < priorWindowLow && positionWindow.windowDays >= 90) {
      position = "new_90d_low";
    } else if (priorWindowLow !== null && currentPrice <= priorWindowLow * (1 + HISTORY.NEAR_LOW_TOLERANCE) && positionWindow.windowDays >= 90) {
      position = "near_90d_low";
    } else if (currentPrice <= positionWindow.median * (1 - HISTORY.MEDIAN_BAND)) {
      position = "below_90d_median";
    } else if (currentPrice >= positionWindow.median * (1 + HISTORY.MEDIAN_BAND)) {
      position = "above_typical_price";
    } else {
      position = "normal_price";
    }
  }

  return {
    currentPrice,
    previousObservedPrice,
    sampleCount: points.length,
    distinctDays,
    spanDays,
    firstSeen: new Date(first.ms).toISOString(),
    lastSeen: new Date(last.ms).toISOString(),
    windows,
    allTimeLow: Math.min(...prices),
    allTimeHigh: Math.max(...prices),
    previousLow,
    pctVsPreviousLow: previousLow !== null ? round2(((currentPrice - previousLow) / previousLow) * 100) : null,
    pctBelowMedian,
    volatilityRatio,
    erratic,
    quality,
    qualityReasons: reasons,
    position,
    positionWindowDays,
  };
}

/** True when this history may count as independent evidence ("meaningful": enough samples, days, span, and fresh). */
export function isMeaningfulHistory(stats: HistoryStats): boolean {
  return stats.quality === "meaningful";
}
