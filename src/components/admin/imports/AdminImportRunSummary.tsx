import { RetryImportButton } from "@/components/admin/imports/RetryImportButton";
import { formatDurationMs } from "@/lib/admin/imports/duration";
import { calculateRejectionRate, describeRunStatus, type RunStatusTone } from "@/lib/admin/imports/status-display";
import type { AdminImportRunDetail } from "@/lib/admin/imports/types";
import { formatDateTime } from "@/lib/format";
import { isRetryableStatus } from "@/operations/imports/retry-policy";

const TONE_CLASS: Record<RunStatusTone, string> = {
  success: "text-save-600",
  "success-warn": "text-amber-700",
  failure: "text-red-600",
  neutral: "text-ink-500",
  "in-progress": "text-brand-600",
};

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
}

export function AdminImportRunSummary({ run }: AdminImportRunSummaryProps) {
  const display = describeRunStatus(run.status, run.itemsRejected);
  const rejectionRate = calculateRejectionRate(run.itemsRejected, run.itemsReceived);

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
          <span className={`text-sm font-semibold ${TONE_CLASS[display.tone]}`}>{display.label}</span>
          {isRetryableStatus(run.status) ? <RetryImportButton runId={run.runId} /> : null}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="Mula" value={formatDateTime(run.startedAt)} />
        <Stat label="Selesai" value={run.completedAt ? formatDateTime(run.completedAt) : "—"} />
        <Stat
          label="Tempoh"
          value={`${formatDurationMs(run.duration.ms)}${run.duration.isOngoing ? " (berjalan)" : ""}`}
        />
        <Stat
          label="Kadar Ditolak"
          value={rejectionRate !== null ? `${(rejectionRate * 100).toFixed(1)}%` : "—"}
        />
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
        <Stat label="Diterima" value={String(run.itemsReceived)} />
        <Stat label="Diproses" value={String(run.itemsProcessed)} />
        <Stat label="Dicipta" value={String(run.itemsCreated)} />
        <Stat label="Dikemas Kini" value={String(run.itemsUpdated)} />
        <Stat label="Ditolak" value={String(run.itemsRejected)} />
      </div>

      <p className="text-xs text-ink-500">
        {run.errorCount} ralat direkodkan untuk larian ini — lihat senarai ralat di bawah.
      </p>
    </div>
  );
}
