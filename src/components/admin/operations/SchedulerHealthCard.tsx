import { Badge } from "@/components/ui/Badge";
import type { AdminSchedulerHealthView } from "@/lib/admin/operations/types";
import { SCHEDULER_STATUS_DISPLAY } from "@/lib/admin/operations/status-display";
import { formatDateTime } from "@/lib/format";

interface SchedulerHealthCardProps {
  health: AdminSchedulerHealthView;
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <p className="text-[11px] text-ink-500">{label}</p>
      <p className="text-sm font-semibold tabular-nums text-ink-900">{value.toLocaleString("ms-MY")}</p>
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
export function SchedulerHealthCard({ health }: SchedulerHealthCardProps) {
  const display = SCHEDULER_STATUS_DISPLAY[health.status];

  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-ink-900">A. Kesihatan Penjadual</h2>
        <Badge tone={display.tone} className={display.className}>
          {display.label}
        </Badge>
      </div>

      <div className="mb-4 grid grid-cols-1 gap-3 text-xs text-ink-500 sm:grid-cols-3">
        <p>
          Tik Terakhir:{" "}
          <span className="tabular-nums text-ink-900">
            {health.lastTickAt ? formatDateTime(health.lastTickAt) : "Belum pernah"}
          </span>
        </p>
        <p>
          Berjaya Terakhir:{" "}
          <span className="tabular-nums text-ink-900">
            {health.lastSuccessAt ? formatDateTime(health.lastSuccessAt) : "—"}
          </span>
        </p>
        <p>
          Gagal Terakhir:{" "}
          <span className="tabular-nums text-ink-900">
            {health.lastFailureAt ? formatDateTime(health.lastFailureAt) : "—"}
          </span>
        </p>
      </div>

      {health.lastFailureSummary ? (
        <p className="mb-4 rounded-lg bg-red-50 p-2 text-xs text-red-700">{health.lastFailureSummary}</p>
      ) : null}

      <div className="grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-9">
        <Stat label="Diperiksa" value={health.sourcesChecked} />
        <Stat label="Layak" value={health.sourcesDue} />
        <Stat label="Dituntut" value={health.sourcesClaimed} />
        <Stat label="Dimulakan" value={health.sourcesStarted} />
        <Stat label="Berjaya" value={health.sourcesSucceeded} />
        <Stat label="Gagal" value={health.sourcesFailed} />
        <Stat label="Dibatalkan" value={health.sourcesCancelled} />
        <Stat label="Sibuk" value={health.sourcesBusy} />
        <Stat label="Tidak Boleh Jalan" value={health.sourcesNotRunnable} />
      </div>
    </div>
  );
}
