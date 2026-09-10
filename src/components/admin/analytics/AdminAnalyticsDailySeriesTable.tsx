import type { AdminAnalyticsDailyClickRow } from "@/lib/admin/analytics/types";

interface AdminAnalyticsDailySeriesTableProps {
  days: AdminAnalyticsDailyClickRow[];
}

/**
 * Task section 11: "one simple daily-click chart/table for last 30 days" —
 * a plain table, not a charting dependency (this codebase has none, and
 * the task explicitly says not to add one for this). Newest day last
 * (chronological reading order), each row's own share-of-max rendered as a
 * simple inline bar — a sparkline in spirit, without a library.
 */
export function AdminAnalyticsDailySeriesTable({ days }: AdminAnalyticsDailySeriesTableProps) {
  if (days.length === 0) {
    return <p className="text-sm text-ink-500">No click data available.</p>;
  }

  const maxTotal = Math.max(1, ...days.map((day) => day.totalClicks));

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[420px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-ink-500">
            <th scope="col" className="py-2 pr-4 font-medium">Date</th>
            <th scope="col" className="py-2 pr-4 font-medium">Total Clicks</th>
            <th scope="col" className="py-2 pr-4 font-medium">Unique Clicks</th>
            <th scope="col" className="py-2 font-medium">Trend</th>
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <tr key={day.date} className="border-b border-line/60 last:border-0">
              <td className="py-1.5 pr-4 tabular-nums text-ink-700">{day.date}</td>
              <td className="py-1.5 pr-4 tabular-nums text-ink-900">{day.totalClicks.toLocaleString("en-US")}</td>
              <td className="py-1.5 pr-4 tabular-nums text-ink-500">{day.uniqueClicks.toLocaleString("en-US")}</td>
              <td className="py-1.5">
                <div className="h-1.5 w-24 overflow-hidden rounded-full bg-canvas">
                  <div
                    className="h-full rounded-full bg-brand-500"
                    style={{ width: `${(day.totalClicks / maxTotal) * 100}%` }}
                  />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
