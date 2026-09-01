import { RecoverStuckRunButton } from "@/components/admin/imports/RecoverStuckRunButton";
import { RequestCancelButton } from "@/components/admin/imports/RequestCancelButton";
import { RetryImportButton } from "@/components/admin/imports/RetryImportButton";
import { Badge } from "@/components/ui/Badge";
import { formatDurationMs } from "@/lib/admin/imports/duration";
import { calculateRejectionRate, describeRunStatus } from "@/lib/admin/imports/status-display";
import type { AdminImportRunDetail } from "@/lib/admin/imports/types";
import type { AdminRole } from "@/lib/auth/types";
import { formatDateTime } from "@/lib/format";
import { isRetryableStatus } from "@/operations/imports/retry-policy";

interface StatProps {
  label: string;
  value: string;
}

function Stat({ label, value }: StatProps) {
  return (
    <div>
      <p className="text-xs text-ink-500">{label}</p>
      <p className="text-lg font-bold tabular-nums text-ink-900">{value}</p>
    </div>
  );
}

interface AdminImportRunSummaryProps {
  run: AdminImportRunDetail;
  /** From requireAdmin() (cached — cheap to call again here), never a browser-supplied value. Only super_admin ever sees Recover Stuck Run. */
  adminRole: AdminRole;
}

export function AdminImportRunSummary({ run, adminRole }: AdminImportRunSummaryProps) {
  const display = describeRunStatus(run.status, run.itemsRejected);
  const rejectionRate = calculateRejectionRate(run.itemsRejected, run.itemsReceived);
  const isInFlight = run.status === "queued" || run.status === "running";

  return (
    <div className="space-y-4 rounded-xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-ink-900">{run.sourceName}</h2>
          <p className="text-sm text-ink-500">
            {run.sourceType}
            {run.marketplaceName ? ` · ${run.marketplaceName}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Badge tone={display.tone}>{display.label}</Badge>
          {isRetryableStatus(run.status) ? <RetryImportButton runId={run.runId} /> : null}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="Started" value={formatDateTime(run.startedAt)} />
        <Stat label="Completed" value={run.completedAt ? formatDateTime(run.completedAt) : "—"} />
        <Stat
          label="Duration"
          value={`${formatDurationMs(run.duration.ms)}${run.duration.isOngoing ? " (running)" : ""}`}
        />
        <Stat
          label="Rejection Rate"
          value={rejectionRate !== null ? `${(rejectionRate * 100).toFixed(1)}%` : "—"}
        />
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
        <Stat label="Received" value={String(run.itemsReceived)} />
        <Stat label="Processed" value={String(run.itemsProcessed)} />
        <Stat label="Created" value={String(run.itemsCreated)} />
        <Stat label="Updated" value={String(run.itemsUpdated)} />
        <Stat label="Rejected" value={String(run.itemsRejected)} />
      </div>

      <p className="text-xs text-ink-500">
        {run.errorCount} error(s) recorded for this run — see the error list below.
      </p>

      {run.websiteCollectionProgress ? (
        <p className="text-xs text-ink-500">
          Website pages processed: {run.websiteCollectionProgress.cursor} / {run.websiteCollectionProgress.total}
          {run.status === "queued" ? " (resumes on the next scheduler tick)" : ""}
        </p>
      ) : null}

      {isInFlight ? (
        <div className="space-y-3 rounded-lg border border-line bg-canvas/60 p-3">
          <h3 className="text-xs font-semibold text-ink-500 uppercase tracking-wide">Run Control</h3>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <Stat label="Last Heartbeat" value={run.heartbeatAt ? formatDateTime(run.heartbeatAt) : "None"} />
            <Stat
              label="Cancellation Requested"
              value={run.cancellationRequestedAt ? formatDateTime(run.cancellationRequestedAt) : "No"}
            />
            <Stat label="Operational Status" value={run.isStale ? "Possibly stuck" : "Running"} />
          </div>

          <p className="text-xs text-ink-500">
            Cancellation is cooperative: it can only stop between processed records, not immediately halt an
            in-flight external request.
          </p>

          <div className="flex flex-wrap items-center gap-3">
            {run.cancellationRequestedAt ? (
              <span className="text-sm font-medium text-warn-600">Cancellation requested</span>
            ) : (
              <RequestCancelButton runId={run.runId} />
            )}

            {run.isStale ? (
              adminRole === "super_admin" ? (
                <RecoverStuckRunButton runId={run.runId} />
              ) : (
                <span className="text-xs text-warn-600">
                  This run may be stuck. Only a super admin can recover it.
                </span>
              )
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
