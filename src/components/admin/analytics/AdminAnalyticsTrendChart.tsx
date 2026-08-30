import type { TrendBucket } from "@/lib/admin/analytics/date-range";
import { formatDateTime, formatShortDate } from "@/lib/format";

interface AdminAnalyticsTrendChartProps {
  buckets: TrendBucket[];
  granularity: "hour" | "day";
}

const CHART_HEIGHT = 96;
const BAR_MIN_HEIGHT = 2;

/**
 * A dependency-free SVG bar chart — no charting library is already present
 * in this project (see package.json), and this task explicitly prefers a
 * lightweight rendering over adding one for a single trend view. Purely
 * presentational: every bucket already carries a real, non-fabricated count
 * (see buildTrendBuckets, date-range.ts) — this component only scales and
 * draws it.
 */
export function AdminAnalyticsTrendChart({ buckets, granularity }: AdminAnalyticsTrendChartProps) {
  if (buckets.length === 0) {
    return <p className="text-sm text-ink-500">No click data for this range.</p>;
  }

  const maxCount = Math.max(1, ...buckets.map((bucket) => bucket.count));
  const barWidth = 100 / buckets.length;

  const labelFor = (bucket: TrendBucket) =>
    granularity === "hour"
      ? new Date(bucket.bucketStart).toLocaleTimeString("en-US", { hour: "2-digit", timeZone: "Asia/Kuala_Lumpur" })
      : formatShortDate(bucket.bucketStart);

  return (
    <div>
      <svg
        role="img"
        aria-label="Click trend"
        viewBox={`0 0 100 ${CHART_HEIGHT}`}
        preserveAspectRatio="none"
        className="h-32 w-full"
      >
        {buckets.map((bucket, index) => {
          const barHeight = Math.max(BAR_MIN_HEIGHT, (bucket.count / maxCount) * (CHART_HEIGHT - 4));

          return (
            <rect
              key={bucket.bucketStart}
              x={index * barWidth + barWidth * 0.15}
              y={CHART_HEIGHT - barHeight}
              width={barWidth * 0.7}
              height={barHeight}
              className="fill-brand-500"
            >
              <title>
                {formatDateTime(bucket.bucketStart)}: {bucket.count} clicks
              </title>
            </rect>
          );
        })}
      </svg>

      <div className="mt-1 flex justify-between text-[10px] text-ink-500">
        <span>{labelFor(buckets[0])}</span>
        {buckets.length > 1 ? <span>{labelFor(buckets[buckets.length - 1])}</span> : null}
      </div>
    </div>
  );
}
