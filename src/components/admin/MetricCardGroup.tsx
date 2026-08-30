import { AdminCard } from "@/components/admin/ui/AdminCard";
import { cn } from "@/lib/utils";
import type { MetricValue } from "@/lib/admin/types";

interface MetricCardProps {
  label: string;
  metric: MetricValue;
}

/**
 * Renders either the real count or an explicit "unavailable" state — never a
 * fabricated 0 when the underlying query actually failed. See MetricValue's
 * own doc comment (src/lib/admin/types.ts) for why that distinction matters.
 */
function MetricCard({ label, metric }: MetricCardProps) {
  return (
    <div>
      <p className="text-xs text-ink-500">{label}</p>
      <p
        className={cn(
          "text-2xl font-extrabold tabular-nums",
          metric.status === "ok" ? "text-ink-900" : "text-ink-300"
        )}
      >
        {metric.status === "ok" ? metric.value.toLocaleString("en-US") : "—"}
      </p>
      {metric.status === "error" ? (
        <p className="text-xs text-warn-600">Unavailable</p>
      ) : null}
    </div>
  );
}

interface MetricCardGroupProps {
  title: string;
  metrics: MetricCardProps[];
}

export function MetricCardGroup({ title, metrics }: MetricCardGroupProps) {
  return (
    <AdminCard title={title}>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {metrics.map(({ label, metric }) => (
          <MetricCard key={label} label={label} metric={metric} />
        ))}
      </div>
    </AdminCard>
  );
}
