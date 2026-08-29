import Link from "next/link";

import { Badge } from "@/components/ui/Badge";
import type { AdminSourceHealthRow } from "@/lib/admin/operations/types";
import { formatDateTime } from "@/lib/format";
import { OPERATIONAL_SOURCE_HEALTH_LABELS, type OperationalSourceHealthStatus } from "@/operations/monitoring/source-health";

const HEALTH_BADGE: Record<
  OperationalSourceHealthStatus,
  { tone: "save" | "warn" | "neutral" | "custom"; className?: string }
> = {
  healthy: { tone: "save" },
  attention: { tone: "custom", className: "bg-orange-50 text-orange-700 ring-orange-200" },
  stale: { tone: "warn" },
  running: { tone: "custom", className: "bg-blue-50 text-blue-700 ring-blue-200" },
  failed: { tone: "custom", className: "bg-red-50 text-red-700 ring-red-200" },
  not_configured: { tone: "neutral" },
  inactive: { tone: "neutral" },
};

interface SourceHealthTableProps {
  sources: AdminSourceHealthRow[];
}

/**
 * Section B — Source Health. Derived by
 * src/operations/monitoring/source-health.ts's deriveOperationalSourceHealth,
 * a 7-value vocabulary deliberately separate from /admin/sources' own
 * 6-value AdminSourceHealth — see that module's doc for why. Backed by
 * src/lib/admin/operations/queries.ts's own 2-query fetch (never N+1).
 */
export function SourceHealthTable({ sources }: SourceHealthTableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1100px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-ink-500">
            <th scope="col" className="py-2 pr-4 font-medium">Sumber</th>
            <th scope="col" className="py-2 pr-4 font-medium">Kesihatan</th>
            <th scope="col" className="py-2 pr-4 font-medium">Berjaya Terakhir</th>
            <th scope="col" className="py-2 pr-4 font-medium">Cubaan Terakhir</th>
            <th scope="col" className="py-2 pr-4 font-medium">Gagal Terakhir</th>
            <th scope="col" className="py-2 pr-4 font-medium">Larian Berjadual Seterusnya</th>
            <th scope="col" className="py-2 pr-4 font-medium">Sedang Berjalan</th>
            <th scope="col" className="py-2 font-medium">Penjadualan</th>
          </tr>
        </thead>
        <tbody>
          {sources.map((source) => {
            const badge = HEALTH_BADGE[source.health];

            return (
              <tr key={source.sourceId} className="border-b border-line/60 align-top last:border-0">
                <td className="py-2.5 pr-4">
                  <Link
                    href={`/admin/imports?source=${encodeURIComponent(source.sourceSlug)}`}
                    className="font-semibold text-ink-900 hover:text-brand-600"
                  >
                    {source.sourceName}
                  </Link>
                </td>
                <td className="py-2.5 pr-4">
                  <Badge tone={badge.tone} className={badge.className}>
                    {OPERATIONAL_SOURCE_HEALTH_LABELS[source.health]}
                  </Badge>
                </td>
                <td className="py-2.5 pr-4 text-xs text-ink-500 tabular-nums">
                  {source.lastSuccessAt ? formatDateTime(source.lastSuccessAt) : "—"}
                </td>
                <td className="py-2.5 pr-4 text-xs text-ink-500 tabular-nums">
                  {source.lastAttemptedAt ? formatDateTime(source.lastAttemptedAt) : "—"}
                </td>
                <td className="py-2.5 pr-4 text-xs text-ink-500 tabular-nums">
                  {source.lastFailureAt ? formatDateTime(source.lastFailureAt) : "—"}
                </td>
                <td className="py-2.5 pr-4 text-xs text-ink-500 tabular-nums">
                  {source.nextRunAt ? formatDateTime(source.nextRunAt) : "—"}
                </td>
                <td className="py-2.5 pr-4 text-xs">
                  {source.currentRunningImportRunId ? (
                    <Link
                      href={`/admin/imports/${source.currentRunningImportRunId}`}
                      className="font-semibold text-brand-600 hover:underline"
                    >
                      Lihat larian
                    </Link>
                  ) : (
                    <span className="text-ink-300">—</span>
                  )}
                </td>
                <td className="py-2.5 text-xs">
                  <span className={source.scheduleEnabled ? "font-medium text-save-600" : "font-medium text-ink-400"}>
                    {source.scheduleEnabled ? "Diaktifkan" : "Dimatikan"}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
