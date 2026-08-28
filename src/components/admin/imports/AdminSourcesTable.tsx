import Link from "next/link";

import { ManageSourceScheduleControls } from "@/components/admin/imports/ManageSourceScheduleControls";
import { RunSourceButton } from "@/components/admin/imports/RunSourceButton";
import { Badge } from "@/components/ui/Badge";
import { getSourceSchedulingCapability, type SourceSchedulingCapabilityReason } from "@/ingestion/registry";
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
  source_not_configured: "Konfigurasi belum lengkap",
};

/**
 * Reuses src/ingestion/registry.ts's getSourceSchedulingCapability — the
 * SAME check every schedule mutation action re-runs server-side
 * (src/operations/scheduler/schedule-mutation-policy.ts) — so what's shown
 * here can never drift from what those actions will actually allow. Today
 * this is exactly the wording the task specifies for 'local-fixture'
 * ("scheduling_not_allowed") and for a not-yet-registered source
 * ("not_registered").
 */
const SCHEDULING_CAPABILITY_LABEL: Record<SourceSchedulingCapabilityReason, string> = {
  not_registered: "No registered scheduling adapter",
  development_only: "Development-only source — scheduling unavailable in production",
  not_configured: "Configuration incomplete — scheduling unavailable until configured",
  scheduling_not_allowed: "Manual development source — scheduling unavailable",
};

interface AdminSourcesTableProps {
  sources: AdminSourceRow[];
  /** Whether the CURRENTLY SIGNED-IN admin is super_admin — drives whether schedule mutation controls render at all. Never used as the actual authorization boundary: every action re-checks requireAdmin() + the role itself, server-side. */
  isSuperAdmin: boolean;
}

/**
 * `data_sources.configuration` is never selected by the underlying query
 * (src/lib/admin/imports/sources.ts) and is never rendered here — establish
 * this as a hard rule for the whole admin Sources area, since it may later
 * hold credentials.
 *
 * Scheduling columns (Penjadualan / Selang / Larian Berjadual Seterusnya /
 * Tuntutan Terakhir) are READ-ONLY DISPLAY for every admin, sourced from
 * supabase/migrations/0010_source_scheduling.sql. "Tuntutan Terakhir" is the
 * scheduler's own CLAIM time (src/operations/scheduler/claim.ts), not when
 * the resulting import itself started or finished.
 *
 * "Urus Jadual" is the one MUTABLE column: it shows
 * <ManageSourceScheduleControls> only for a `super_admin` viewing a source
 * the registry confirms is schedulable, a plain capability label
 * (SCHEDULING_CAPABILITY_LABEL) for a source that can never be scheduled at
 * all regardless of role (e.g. 'local-fixture'), and nothing for a regular
 * `admin` viewing an otherwise-schedulable source — they get inspection
 * only, per this table's admin/super_admin split.
 */
export function AdminSourcesTable({ sources, isSuperAdmin }: AdminSourcesTableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1900px] text-left text-sm">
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
            <th scope="col" className="py-2 pr-4 font-medium">Penjadualan</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Selang</th>
            <th scope="col" className="py-2 pr-4 font-medium">Larian Berjadual Seterusnya</th>
            <th scope="col" className="py-2 pr-4 font-medium">Tuntutan Terakhir</th>
            <th scope="col" className="py-2 pr-4 font-medium">Urus Jadual</th>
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
            const schedulingCapability = getSourceSchedulingCapability(source.slug);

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
                <td className="py-2.5 pr-4">
                  <span
                    className={
                      source.scheduling.scheduleEnabled
                        ? "font-medium text-save-600"
                        : "font-medium text-ink-400"
                    }
                  >
                    {source.scheduling.scheduleEnabled ? "Diaktifkan" : "Dimatikan"}
                  </span>
                </td>
                <td className="py-2.5 pr-4 text-right tabular-nums text-ink-500">
                  {source.scheduling.scheduleIntervalMinutes !== null
                    ? `${source.scheduling.scheduleIntervalMinutes} min`
                    : "—"}
                </td>
                <td className="py-2.5 pr-4 text-xs text-ink-500 tabular-nums">
                  {source.scheduling.nextRunAt ? formatDateTime(source.scheduling.nextRunAt) : "—"}
                </td>
                <td className="py-2.5 pr-4 text-xs text-ink-500 tabular-nums">
                  {source.scheduling.lastScheduledAt ? formatDateTime(source.scheduling.lastScheduledAt) : "—"}
                </td>
                <td className="py-2.5 pr-4">
                  {!schedulingCapability.schedulable ? (
                    <p className="max-w-48 text-[11px] text-ink-400">
                      {SCHEDULING_CAPABILITY_LABEL[schedulingCapability.reason]}
                    </p>
                  ) : !isSuperAdmin ? (
                    <span className="text-[11px] text-ink-300">—</span>
                  ) : (
                    <ManageSourceScheduleControls
                      sourceId={source.sourceId}
                      sourceName={source.name}
                      scheduleEnabled={source.scheduling.scheduleEnabled}
                      currentIntervalMinutes={source.scheduling.scheduleIntervalMinutes}
                    />
                  )}
                </td>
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
