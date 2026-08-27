import { formatDateTime } from "@/lib/format";
import type { RecentImportRunsResult } from "@/lib/admin/types";

const STATUS_TONE: Record<string, string> = {
  succeeded: "text-save-600",
  failed: "text-red-600",
  cancelled: "text-ink-500",
  running: "text-amber-700",
  queued: "text-ink-500",
};

interface RecentImportRunsTableProps {
  result: RecentImportRunsResult;
}

/** Newest ~10 `import_runs` rows, joined to their source name. Read-only — no rerun/retry controls yet. */
export function RecentImportRunsTable({ result }: RecentImportRunsTableProps) {
  if (result.status === "error") {
    return (
      <p className="text-sm text-ink-500">Senarai larian import tidak tersedia buat masa ini.</p>
    );
  }

  if (result.runs.length === 0) {
    return <p className="text-sm text-ink-500">Belum ada larian import direkodkan.</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-ink-500">
            <th scope="col" className="py-2 pr-4 font-medium">Sumber</th>
            <th scope="col" className="py-2 pr-4 font-medium">Status</th>
            <th scope="col" className="py-2 pr-4 font-medium">Mula</th>
            <th scope="col" className="py-2 pr-4 font-medium">Selesai</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Terima</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Proses</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Cipta</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Kemas Kini</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Tolak</th>
            <th scope="col" className="py-2 text-right font-medium">Ralat</th>
          </tr>
        </thead>
        <tbody>
          {result.runs.map((run) => (
            <tr key={run.id} className="border-b border-line/60 last:border-0">
              <td className="py-2 pr-4 text-ink-900">{run.sourceName ?? "Tidak diketahui"}</td>
              <td className={`py-2 pr-4 font-medium ${STATUS_TONE[run.status] ?? "text-ink-700"}`}>
                {run.status}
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
