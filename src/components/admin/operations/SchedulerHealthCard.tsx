import { AdminCard } from "@/components/admin/ui/AdminCard";
import { Badge } from "@/components/ui/Badge";
import type { AdminSchedulerHealthView } from "@/lib/admin/operations/types";
import { SCHEDULER_STATUS_DISPLAY } from "@/lib/admin/operations/status-display";
import { formatDateTime } from "@/lib/format";

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <p className="text-[11px] text-ink-500">{label}</p>
      <p className="text-sm font-semibold tabular-nums text-ink-900">{value.toLocaleString("en-US")}</p>
    </div>
  );
}

/**
 * Section A — Scheduler Health. Reads the compact `scheduler_health_state`
 * singleton row (src/operations/monitoring/repository.ts) — never one row
 * per tick, see that module's own doc on why. `status` is derived purely
 * from the timestamps (deriveSchedulerStatus), not from `errorsCount` —
 * individual per-source failures within an otherwise-successful tick are
 * normal, ongoing operation, surfaced via the counts grid below, not a
 * scheduler-level problem.
 */
export function SchedulerHealthCard({ health }: { health: AdminSchedulerHealthView }) {
  const display = SCHEDULER_STATUS_DISPLAY[health.status];

  return (
    <AdminCard
      title="A. Scheduler Health"
      actions={<Badge tone={display.tone}>{display.label}</Badge>}
    >
      <div className="mb-4 grid grid-cols-1 gap-3 text-xs text-ink-500 sm:grid-cols-3">
        <p>
          Last Tick:{" "}
          <span className="tabular-nums text-ink-900">
            {health.lastTickAt ? formatDateTime(health.lastTickAt) : "Never"}
          </span>
        </p>
        <p>
          Last Success:{" "}
          <span className="tabular-nums text-ink-900">
            {health.lastSuccessAt ? formatDateTime(health.lastSuccessAt) : "—"}
          </span>
        </p>
        <p>
          Last Failure:{" "}
          <span className="tabular-nums text-ink-900">
            {health.lastFailureAt ? formatDateTime(health.lastFailureAt) : "—"}
          </span>
        </p>
      </div>

      {health.lastFailureSummary ? (
        <p className="mb-4 rounded-lg bg-danger-50 p-2 text-xs text-danger-700">{health.lastFailureSummary}</p>
      ) : null}

      <div className="grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-9">
        <Stat label="Checked" value={health.sourcesChecked} />
        <Stat label="Due" value={health.sourcesDue} />
        <Stat label="Claimed" value={health.sourcesClaimed} />
        <Stat label="Started" value={health.sourcesStarted} />
        <Stat label="Succeeded" value={health.sourcesSucceeded} />
        <Stat label="Failed" value={health.sourcesFailed} />
        <Stat label="Cancelled" value={health.sourcesCancelled} />
        <Stat label="Busy" value={health.sourcesBusy} />
        <Stat label="Not Runnable" value={health.sourcesNotRunnable} />
      </div>
    </AdminCard>
  );
}
