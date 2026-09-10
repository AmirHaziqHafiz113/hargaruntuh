interface BreakdownEntry {
  label: string;
  clicks: number;
  /** Approximate unique clicks (COUNT DISTINCT visitor_hash) — omitted entirely (never shown as "0 unique") on a breakdown that hasn't been updated to pass it. */
  uniqueClicks?: number;
  percentage: number;
}

interface AdminAnalyticsBreakdownListProps {
  entries: BreakdownEntry[];
  emptyMessage: string;
}

/** A ranked list with a percentage-of-total bar — reused for the marketplace, placement, and campaign breakdowns. No pagination: all three are small, bounded-cardinality breakdowns (see the task's own "usually no pagination needed" note for marketplaces). */
export function AdminAnalyticsBreakdownList({ entries, emptyMessage }: AdminAnalyticsBreakdownListProps) {
  if (entries.length === 0) {
    return <p className="text-sm text-ink-500">{emptyMessage}</p>;
  }

  return (
    <ul className="space-y-2">
      {entries.map((entry) => (
        <li key={entry.label}>
          <div className="mb-1 flex items-center justify-between text-sm">
            <span className="truncate text-ink-900">{entry.label}</span>
            <span className="shrink-0 tabular-nums text-ink-500">
              {entry.clicks.toLocaleString("en-US")}
              {entry.uniqueClicks !== undefined ? ` (${entry.uniqueClicks.toLocaleString("en-US")} unique)` : ""} (
              {entry.percentage.toFixed(1)}%)
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-canvas">
            <div className="h-full rounded-full bg-brand-500" style={{ width: `${entry.percentage}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
