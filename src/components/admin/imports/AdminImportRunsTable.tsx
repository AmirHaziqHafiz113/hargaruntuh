import Link from "next/link";

import { Badge } from "@/components/ui/Badge";
import { formatDurationMs } from "@/lib/admin/imports/duration";
import { describeRunStatus } from "@/lib/admin/imports/status-display";
import type { AdminImportRunRow } from "@/lib/admin/imports/types";
import { formatDateTime } from "@/lib/format";

interface AdminImportRunsTableProps {
  runs: AdminImportRunRow[];
}

/**
 * A dedicated column, separate from the core status badge — a running
 * import staying "Running" in Status while ALSO surfacing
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
    ? "Cancellation requested"
    : run.isStale
      ? "Possibly stuck"
      : "Running";

  const toneClass = run.cancellationRequestedAt
    ? "text-warn-600"
    : run.isStale
      ? "text-danger-600"
      : "text-brand-600";

  return (
    <div>
      <p className={`font-medium ${toneClass}`}>{label}</p>
      <p className="text-[11px] text-ink-500 tabular-nums">
        {run.heartbeatAt ? `Heartbeat: ${formatDateTime(run.heartbeatAt)}` : "No heartbeat"}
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
            <th scope="col" className="py-2 pr-4 font-medium">Source</th>
            <th scope="col" className="py-2 pr-4 font-medium">Marketplace</th>
            <th scope="col" className="py-2 pr-4 font-medium">Status</th>
            <th scope="col" className="py-2 pr-4 font-medium">Control</th>
            <th scope="col" className="py-2 pr-4 font-medium">Started</th>
            <th scope="col" className="py-2 pr-4 font-medium">Duration</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Received</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Processed</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Created</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Updated</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Rejected</th>
            <th scope="col" className="py-2 text-right font-medium">Errors</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => {
            const display = describeRunStatus(run.status, run.itemsRejected);

            return (
              <tr key={run.runId} className="border-b border-line/60 last:border-0 hover:bg-canvas/60">
                <td className="py-2 pr-4">
                  <Link
                    href={`/admin/imports/${run.runId}`}
                    className="font-semibold text-ink-900 hover:text-brand-600"
                  >
                    {run.sourceName}
                  </Link>
                </td>
                <td className="py-2 pr-4 text-ink-500">{run.marketplaceName ?? "—"}</td>
                <td className="py-2 pr-4">
                  <Badge tone={display.tone}>{display.label}</Badge>
                </td>
                <td className="py-2 pr-4 text-xs">
                  <ControlCell run={run} />
                </td>
                <td className="py-2 pr-4 text-ink-500 tabular-nums">{formatDateTime(run.startedAt)}</td>
                <td className="py-2 pr-4 text-ink-500 tabular-nums">
                  {formatDurationMs(run.duration.ms)}
                  {run.duration.isOngoing ? " (running)" : ""}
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
