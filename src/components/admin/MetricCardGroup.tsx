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
        {metric.status === "ok" ? metric.value.toLocaleString("ms-MY") : "—"}
      </p>
      {metric.status === "error" ? (
        <p className="text-xs text-amber-700">Tidak tersedia</p>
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
    <div className="rounded-xl border border-line bg-surface p-4">
      <h2 className="mb-3 text-sm font-semibold text-ink-900">{title}</h2>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {metrics.map(({ label, metric }) => (
          <MetricCard key={label} label={label} metric={metric} />
        ))}
      </div>
    </div>
  );
}
