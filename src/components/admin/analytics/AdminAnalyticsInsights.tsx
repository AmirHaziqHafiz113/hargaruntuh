import { AdminCard } from "@/components/admin/ui/AdminCard";

interface AdminAnalyticsInsightsProps {
  insights: string[];
}

/** Task section 21 — deterministic, fact-only sentences (buildAnalyticsInsights). Renders nothing at all when there's nothing to say, rather than an empty card. */
export function AdminAnalyticsInsights({ insights }: AdminAnalyticsInsightsProps) {
  if (insights.length === 0) {
    return null;
  }

  return (
    <AdminCard title="Insights">
      <ul className="space-y-1.5 text-sm text-ink-700">
        {insights.map((insight) => (
          <li key={insight} className="flex gap-2">
            <span aria-hidden className="text-brand-500">•</span>
            {insight}
          </li>
        ))}
      </ul>
    </AdminCard>
  );
}
