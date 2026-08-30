import { Badge } from "@/components/ui/Badge";
import { statusBadgeTone } from "@/lib/admin/status-badge";
import { formatDateTime } from "@/lib/format";
import type { RecentImportRunsResult } from "@/lib/admin/types";

interface RecentImportRunsTableProps {
  result: RecentImportRunsResult;
}

/** Newest ~10 `import_runs` rows, joined to their source name. Read-only — no rerun/retry controls yet. */
export function RecentImportRunsTable({ result }: RecentImportRunsTableProps) {
  if (result.status === "error") {
    return <p className="text-sm text-ink-500">Import run history is unavailable right now.</p>;
  }

  if (result.runs.length === 0) {
    return <p className="text-sm text-ink-500">No import runs recorded yet.</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-ink-500">
            <th scope="col" className="py-2 pr-4 font-medium">Source</th>
            <th scope="col" className="py-2 pr-4 font-medium">Status</th>
            <th scope="col" className="py-2 pr-4 font-medium">Started</th>
            <th scope="col" className="py-2 pr-4 font-medium">Completed</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Received</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Processed</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Created</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Updated</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Rejected</th>
            <th scope="col" className="py-2 text-right font-medium">Errors</th>
          </tr>
        </thead>
        <tbody>
          {result.runs.map((run) => (
            <tr key={run.id} className="border-b border-line/60 last:border-0 hover:bg-canvas/60">
              <td className="py-2 pr-4 text-ink-900">{run.sourceName ?? "Unknown"}</td>
              <td className="py-2 pr-4">
                <Badge tone={statusBadgeTone(run.status)}>{run.status}</Badge>
              </td>
              <td className="py-2 pr-4 text-ink-500 tabular-nums">{formatDateTime(run.startedAt)}</td>
              <td className="py-2 pr-4 text-ink-500 tabular-nums">
                {run.completedAt ? formatDateTime(run.completedAt) : "—"}
              </td>
              <td className="py-2 pr-4 text-right tabular-nums">{run.itemsReceived}</td>
              <td className="py-2 pr-4 text-right tabular-nums">{run.itemsProcessed}</td>
              <td className="py-2 pr-4 text-right tabular-nums">{run.itemsCreated}</td>
              <td className="py-2 pr-4 text-right tabular-nums">{run.itemsUpdated}</td>
              <td className="py-2 pr-4 text-right tabular-nums">{run.itemsRejected}</td>
              <td className="py-2 text-right tabular-nums">{run.errorCount}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
