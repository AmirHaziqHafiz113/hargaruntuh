import Link from "next/link";

import { RunSourceButton } from "@/components/admin/imports/RunSourceButton";
import { Badge } from "@/components/ui/Badge";
import { SOURCE_HEALTH_LABELS } from "@/lib/admin/imports/health";
import type { AdminSourceHealth, AdminSourceRow } from "@/lib/admin/imports/types";
import { formatDateTime } from "@/lib/format";
import { checkSourcePreconditions, type SourcePreconditionFailure } from "@/operations/imports/preconditions";

const HEALTH_BADGE: Record<AdminSourceHealth, { tone: "save" | "warn" | "neutral" | "custom"; className?: string }> = {
  healthy: { tone: "save" },
  warning: { tone: "warn" },
  attention: { tone: "custom", className: "bg-red-50 text-red-700 ring-red-200" },
  inactive: { tone: "neutral" },
  "never-run": { tone: "neutral" },
  running: { tone: "custom", className: "bg-blue-50 text-blue-700 ring-blue-200" },
};

/**
 * Reuses src/operations/imports/preconditions.ts — the SAME pure check
 * runSourceNowAction re-runs server-side before actually executing — so the
 * capability shown here can never drift from what the action will actually
 * allow. Never a second, independently-maintained copy of this logic.
 */
const CAPABILITY_LABEL: Record<SourcePreconditionFailure, string> = {
  source_inactive: "Tiada eksekusi — tidak aktif",
  source_not_registered: "Tiada adapter berdaftar",
  source_environment_blocked: "Pembangunan sahaja",
};

interface AdminSourcesTableProps {
  sources: AdminSourceRow[];
}

/**
 * `data_sources.configuration` is never selected by the underlying query
 * (src/lib/admin/imports/sources.ts) and is never rendered here — establish
 * this as a hard rule for the whole admin Sources area, since it may later
 * hold credentials.
 */
export function AdminSourcesTable({ sources }: AdminSourcesTableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1350px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-ink-500">
            <th scope="col" className="py-2 pr-4 font-medium">Sumber</th>
            <th scope="col" className="py-2 pr-4 font-medium">Marketplace</th>
            <th scope="col" className="py-2 pr-4 font-medium">Status</th>
            <th scope="col" className="py-2 pr-4 font-medium">Kesihatan</th>
            <th scope="col" className="py-2 pr-4 font-medium">Larian Terakhir</th>
            <th scope="col" className="py-2 pr-4 font-medium">Berjaya Terakhir</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Jumlah Larian</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Larian Gagal</th>
            <th scope="col" className="py-2 font-medium">Tindakan</th>
          </tr>
        </thead>
        <tbody>
          {sources.map((source) => {
            const badge = HEALTH_BADGE[source.health];
            const capabilityFailure = checkSourcePreconditions({
              isActive: source.isActive,
              slug: source.slug,
            });

            return (
              <tr key={source.sourceId} className="border-b border-line/60 align-top last:border-0">
                <td className="py-2.5 pr-4">
                  <Link
                    href={`/admin/imports?source=${encodeURIComponent(source.slug)}`}
                    className="font-semibold text-ink-900 hover:text-brand-600"
                  >
                    {source.name}
                  </Link>
                  <p className="text-xs text-ink-500">{source.sourceType}</p>
                </td>
                <td className="py-2.5 pr-4 text-ink-500">{source.marketplaceName ?? "—"}</td>
                <td className="py-2.5 pr-4">
                  <span className={source.isActive ? "font-medium text-save-600" : "font-medium text-ink-400"}>
                    {source.isActive ? "Aktif" : "Tidak Aktif"}
                  </span>
                </td>
                <td className="py-2.5 pr-4">
                  <Badge tone={badge.tone} className={badge.className}>
                    {SOURCE_HEALTH_LABELS[source.health]}
                  </Badge>
                </td>
                <td className="py-2.5 pr-4 text-xs text-ink-500">
                  {source.latestRunAt ? (
                    <>
                      <p className="tabular-nums">{formatDateTime(source.latestRunAt)}</p>
                      <p>{source.latestRunStatus}</p>
                    </>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="py-2.5 pr-4 text-xs text-ink-500 tabular-nums">
                  {source.latestSuccessAt ? formatDateTime(source.latestSuccessAt) : "—"}
                </td>
                <td className="py-2.5 pr-4 text-right tabular-nums">{source.totalRuns}</td>
                <td className="py-2.5 pr-4 text-right tabular-nums">{source.failedRunCount}</td>
                <td className="py-2.5">
                  {capabilityFailure === null ? (
                    <RunSourceButton sourceId={source.sourceId} sourceName={source.name} />
                  ) : (
                    <p className="max-w-40 text-[11px] text-ink-400">
                      {CAPABILITY_LABEL[capabilityFailure]}
                    </p>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
