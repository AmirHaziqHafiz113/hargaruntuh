import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/get-dictionary";
import { formatPrice, formatShortDate } from "@/lib/format";
import { collapseToChartStates } from "@/lib/products/price-history-chart";
import type { PriceAnalytics, RawPriceObservation } from "@/pricing/types";

interface PriceHistoryChartProps {
  /** The SAME full, uncapped observation list `analytics` was computed from — see the caller (products/[slug]/page.tsx). Never the table's capped/collapsed display rows. */
  observations: RawPriceObservation[];
  analytics: PriceAnalytics;
  locale: Locale;
  dictionary: Dictionary;
}

const CHART_WIDTH = 600;
const CHART_HEIGHT = 160;
const PADDING_X = 6;
const PADDING_Y = 14;

/**
 * A lightweight SVG line chart for one listing's price history — no
 * charting library, server-rendered (pure computation from data the caller
 * already fetched, no client JavaScript). Every plotted point is a REAL
 * recorded price state; consecutive real points are connected with a
 * straight segment, but no point is ever invented between them, and the
 * axes are never rescaled to flatter the data — see the module doc on
 * `collapseToStates` and the task's own "no fake data/interpolation, do not
 * misrepresent time/price scale" requirements.
 *
 * The chart itself is `aria-hidden` — screen readers get the same
 * information through the adjacent `sr-only` textual summary
 * (`dictionary.productDetail.priceChartSummary`) instead of trying to
 * describe an SVG shape.
 */
export function PriceHistoryChart({ observations, analytics, locale, dictionary }: PriceHistoryChartProps) {
  const states = collapseToChartStates(observations);

  if (states.length === 0) {
    return null;
  }

  const d = dictionary.productDetail;
  const lowPriceText = formatPrice(analytics.allTimeLow);
  const highPriceText = formatPrice(analytics.allTimeHigh);
  const currentPriceText = formatPrice(analytics.currentPrice);
  const summary = d.priceChartSummary(lowPriceText, highPriceText, currentPriceText);

  if (states.length === 1) {
    const single = states[0];
    const y = CHART_HEIGHT / 2;

    return (
      <div>
        <svg viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`} className="h-auto w-full" aria-hidden="true">
          <line
            x1={PADDING_X}
            y1={y}
            x2={CHART_WIDTH - PADDING_X}
            y2={y}
            className="stroke-ink-300"
            strokeWidth={2}
            strokeDasharray="5 5"
          />
          <circle cx={CHART_WIDTH / 2} cy={y} r={5} className="fill-brand-500" />
        </svg>
        <p className="mt-2 text-center text-xs text-ink-500">
          {formatShortDate(single.observedAt, locale)} · {formatPrice(single.price)}
        </p>
        <p className="sr-only">
          {d.priceChartSingleObservation} {summary}
        </p>
      </div>
    );
  }

  const first = states[0];
  const last = states[states.length - 1];
  const firstTime = Date.parse(first.observedAt);
  // Guards a divide-by-zero if every observation shares one timestamp — an
  // edge case the real data should never actually produce, but the chart
  // must still render something sane rather than NaN coordinates.
  const timeSpan = Date.parse(last.observedAt) - firstTime || 1;

  const priceLow = analytics.allTimeLow;
  const priceHigh = analytics.allTimeHigh;
  const priceSpan = priceHigh - priceLow;

  const plotWidth = CHART_WIDTH - PADDING_X * 2;
  const plotHeight = CHART_HEIGHT - PADDING_Y * 2;

  function xFor(observedAt: string): number {
    return PADDING_X + ((Date.parse(observedAt) - firstTime) / timeSpan) * plotWidth;
  }

  // A genuinely flat history (every price identical) centers the line
  // rather than pinning it to the bottom edge, which the plain
  // (price - low) / span formula would otherwise do when span is 0.
  function yFor(price: number): number {
    if (priceSpan === 0) {
      return CHART_HEIGHT / 2;
    }

    return PADDING_Y + (1 - (price - priceLow) / priceSpan) * plotHeight;
  }

  const points = states.map((state) => `${xFor(state.observedAt).toFixed(1)},${yFor(state.price).toFixed(1)}`).join(" ");

  // The first state that actually reached the all-time low, if the
  // collapsed series contains one — highlighted as a distinct marker.
  const lowState = states.find((state) => state.price <= priceLow) ?? null;
  const currentX = xFor(last.observedAt);
  // Y uses the CANONICAL current price (analytics.currentPrice), not
  // `last.price` — the two can diverge (see PriceAnalytics.historyMatchesCurrent's
  // own doc), and the marker must be honest about the real current price.
  const currentY = yFor(analytics.currentPrice);

  return (
    <div>
      <svg viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`} className="h-auto w-full" aria-hidden="true">
        <polyline
          points={points}
          fill="none"
          className="stroke-brand-400"
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {lowState && lowState.observedAt !== last.observedAt ? (
          <circle cx={xFor(lowState.observedAt)} cy={yFor(lowState.price)} r={4} className="fill-save-600" />
        ) : null}
        <circle cx={currentX} cy={currentY} r={5} className="fill-brand-600 stroke-canvas" strokeWidth={1.5} />
      </svg>

      <div className="mt-1 flex items-center justify-between text-xs text-ink-400">
        <span>{formatShortDate(first.observedAt, locale)}</span>
        <span>{formatShortDate(last.observedAt, locale)}</span>
      </div>

      <div className="mt-1 flex items-center justify-between text-xs text-ink-500">
        <span>
          {d.statLowestPrice}: {lowPriceText}
        </span>
        <span>
          {d.statHighestPrice}: {highPriceText}
        </span>
      </div>

      <p className="sr-only">{summary}</p>
    </div>
  );
}
