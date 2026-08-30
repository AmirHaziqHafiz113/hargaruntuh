import Link from "next/link";

import { Badge } from "@/components/ui/Badge";
import { statusBadgeTone } from "@/lib/admin/status-badge";
import type { AdminSourceHealthRow } from "@/lib/admin/operations/types";
import { formatDateTime } from "@/lib/format";
import { OPERATIONAL_SOURCE_HEALTH_LABELS, type OperationalSourceHealthStatus } from "@/operations/monitoring/source-health";

/** Maps the 7-value source-health vocabulary onto the shared status-badge tones (src/lib/admin/status-badge.ts). */
const HEALTH_STATUS_KEY: Record<OperationalSourceHealthStatus, string> = {
  healthy: "healthy",
  attention: "attention",
  stale: "stale",
  running: "running",
  failed: "failed",
  not_configured: "not_configured",
  inactive: "inactive",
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
            <th scope="col" className="py-2 pr-4 font-medium">Source</th>
            <th scope="col" className="py-2 pr-4 font-medium">Health</th>
            <th scope="col" className="py-2 pr-4 font-medium">Last Success</th>
            <th scope="col" className="py-2 pr-4 font-medium">Last Attempt</th>
            <th scope="col" className="py-2 pr-4 font-medium">Last Failure</th>
            <th scope="col" className="py-2 pr-4 font-medium">Next Scheduled Run</th>
            <th scope="col" className="py-2 pr-4 font-medium">Running</th>
            <th scope="col" className="py-2 font-medium">Scheduling</th>
          </tr>
        </thead>
        <tbody>
          {sources.map((source) => (
            <tr key={source.sourceId} className="border-b border-line/60 align-top last:border-0 hover:bg-canvas/60">
              <td className="py-2.5 pr-4">
                <Link
                  href={`/admin/imports?source=${encodeURIComponent(source.sourceSlug)}`}
                  className="font-semibold text-ink-900 hover:text-brand-600"
                >
                  {source.sourceName}
                </Link>
              </td>
              <td className="py-2.5 pr-4">
                <Badge tone={statusBadgeTone(HEALTH_STATUS_KEY[source.health])}>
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
                    View run
                  </Link>
                ) : (
                  <span className="text-ink-300">—</span>
                )}
              </td>
              <td className="py-2.5 text-xs">
                <span className={source.scheduleEnabled ? "font-medium text-save-600" : "font-medium text-ink-400"}>
                  {source.scheduleEnabled ? "Enabled" : "Disabled"}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
