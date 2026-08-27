import Link from "next/link";

import { formatDurationMs } from "@/lib/admin/imports/duration";
import { describeRunStatus, type RunStatusTone } from "@/lib/admin/imports/status-display";
import type { AdminImportRunRow } from "@/lib/admin/imports/types";
import { formatDateTime } from "@/lib/format";

const TONE_CLASS: Record<RunStatusTone, string> = {
  success: "text-save-600",
  "success-warn": "text-amber-700",
  failure: "text-red-600",
  neutral: "text-ink-500",
  "in-progress": "text-brand-600",
};

interface AdminImportRunsTableProps {
  runs: AdminImportRunRow[];
}

/**
 * A dedicated column, separate from the core status badge — a running
 * import staying "Sedang Berjalan" in Status while ALSO surfacing
 * heartbeat/cancellation/staleness context here keeps the primary status
 * meaning untouched. "—" for any terminal run: staleness/heartbeat only
 * ever apply to queued/running (see src/operations/imports/stale.ts).
 */
function ControlCell({ run }: { run: AdminImportRunRow }) {
  const isInFlight = run.status === "queued" || run.status === "running";

  if (!isInFlight) {
    return <span className="text-ink-300">—</span>;
  }

  const label = run.cancellationRequestedAt
    ? "Pembatalan diminta"
    : run.isStale
      ? "Mungkin terbengkalai"
      : "Berjalan";

  const toneClass = run.cancellationRequestedAt
    ? "text-amber-700"
    : run.isStale
      ? "text-red-600"
      : "text-brand-600";

  return (
    <div>
      <p className={`font-medium ${toneClass}`}>{label}</p>
      <p className="text-[11px] text-ink-500 tabular-nums">
        {run.heartbeatAt ? `Heartbeat: ${formatDateTime(run.heartbeatAt)}` : "Tiada heartbeat"}
      </p>
    </div>
  );
}

export function AdminImportRunsTable({ runs }: AdminImportRunsTableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1550px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-ink-500">
            <th scope="col" className="py-2 pr-4 font-medium">Sumber</th>
            <th scope="col" className="py-2 pr-4 font-medium">Marketplace</th>
            <th scope="col" className="py-2 pr-4 font-medium">Status</th>
            <th scope="col" className="py-2 pr-4 font-medium">Kawalan</th>
            <th scope="col" className="py-2 pr-4 font-medium">Mula</th>
            <th scope="col" className="py-2 pr-4 font-medium">Tempoh</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Terima</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Proses</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Cipta</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Kemas Kini</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Tolak</th>
            <th scope="col" className="py-2 text-right font-medium">Ralat</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => {
            const display = describeRunStatus(run.status, run.itemsRejected);

            return (
              <tr key={run.runId} className="border-b border-line/60 last:border-0">
                <td className="py-2 pr-4">
                  <Link
                    href={`/admin/imports/${run.runId}`}
                    className="font-semibold text-ink-900 hover:text-brand-600"
                  >
                    {run.sourceName}
                  </Link>
                </td>
                <td className="py-2 pr-4 text-ink-500">{run.marketplaceName ?? "—"}</td>
                <td className={`py-2 pr-4 font-medium ${TONE_CLASS[display.tone]}`}>{display.label}</td>
                <td className="py-2 pr-4 text-xs">
                  <ControlCell run={run} />
                </td>
                <td className="py-2 pr-4 text-ink-500 tabular-nums">{formatDateTime(run.startedAt)}</td>
                <td className="py-2 pr-4 text-ink-500 tabular-nums">
                  {formatDurationMs(run.duration.ms)}
                  {run.duration.isOngoing ? " (berjalan)" : ""}
                </td>
                <td className="py-2 pr-4 text-right tabular-nums">{run.itemsReceived}</td>
                <td className="py-2 pr-4 text-right tabular-nums">{run.itemsProcessed}</td>
                <td className="py-2 pr-4 text-right tabular-nums">{run.itemsCreated}</td>
                <td className="py-2 pr-4 text-right tabular-nums">{run.itemsUpdated}</td>
                <td className="py-2 pr-4 text-right tabular-nums">{run.itemsRejected}</td>
                <td className="py-2 text-right tabular-nums">{run.errorCount}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
