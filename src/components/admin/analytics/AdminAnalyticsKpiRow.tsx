import { AdminCard } from "@/components/admin/ui/AdminCard";
import type { MetricValue } from "@/lib/admin/types";

export interface AdminAnalyticsKpiCard {
  label: string;
  /** Pre-formatted display value — a number (e.g. "1,284") or a name (e.g. a product title) — this component never formats anything itself. */
  value: string;
  /** Omitted entirely when there is nothing honest to say (task section 4: "do not fabricate trend percentages"). */
  secondaryText?: string;
  unavailable?: boolean;
}

interface AdminAnalyticsKpiRowProps {
  cards: AdminAnalyticsKpiCard[];
}

export function metricValueToDisplay(metric: MetricValue): { value: string; unavailable: boolean } {
  return metric.status === "ok" ? { value: metric.value.toLocaleString("en-US"), unavailable: false } : { value: "—", unavailable: true };
}

/**
 * Task section 4's KPI summary row — Total Clicks / Unique Visitors / Top
 * Product / Top Marketplace / Top Traffic Source. Responsive
 * 5 -> 3 -> 2 -> 1 columns as width decreases, per the task's own spec.
 */
export function AdminAnalyticsKpiRow({ cards }: AdminAnalyticsKpiRowProps) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
      {cards.map((card) => (
        <AdminCard key={card.label}>
          <p className="text-xs text-ink-500">{card.label}</p>
          <p className={`mt-1 truncate text-xl font-extrabold ${card.unavailable ? "text-ink-300" : "text-ink-900"}`}>{card.value}</p>
          {card.unavailable ? (
            <p className="text-xs text-warn-600">Unavailable</p>
          ) : card.secondaryText ? (
            <p className="text-xs text-ink-500">{card.secondaryText}</p>
          ) : null}
        </AdminCard>
      ))}
    </div>
  );
}
