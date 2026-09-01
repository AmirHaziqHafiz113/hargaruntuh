import Link from "next/link";

import { AddWatchUrlForm } from "@/components/admin/imports/AddWatchUrlForm";
import { CollectProductsButton } from "@/components/admin/imports/CollectProductsButton";
import { DiscoverSiteButton } from "@/components/admin/imports/DiscoverSiteButton";
import { FindDealPagesButton } from "@/components/admin/imports/FindDealPagesButton";
import { ManageSourceButton } from "@/components/admin/imports/ManageSourceButton";
import { ManageSourceScheduleControls } from "@/components/admin/imports/ManageSourceScheduleControls";
import { RunSourceButton } from "@/components/admin/imports/RunSourceButton";
import { Badge } from "@/components/ui/Badge";
import { getDynamicSchedulingCapability } from "@/ingestion/dynamic-registry";
import type { SourceSchedulingCapabilityReason } from "@/ingestion/registry";
import { SOURCE_HEALTH_LABELS } from "@/lib/admin/imports/health";
import { statusBadgeTone } from "@/lib/admin/status-badge";
import type { AdminSourceHealth, AdminSourceRow } from "@/lib/admin/imports/types";
import { formatDateTime } from "@/lib/format";
import { checkSourcePreconditions, type SourcePreconditionFailure } from "@/operations/imports/preconditions";
import { WEB_CRAWL_SOURCE_TYPE } from "@/operations/retailers/types";

/** Friendlier label for a raw `source_type` value, shown instead of it — today only `web-crawl` (Promo Discovery) has a nicer name; every other type still renders its raw value, unchanged. */
const SOURCE_TYPE_LABEL: Partial<Record<string, string>> = {
  [WEB_CRAWL_SOURCE_TYPE]: "Website",
};

/** Maps the 6-value admin source-health vocabulary onto the shared status-badge tones (src/lib/admin/status-badge.ts). */
const HEALTH_STATUS_KEY: Record<AdminSourceHealth, string> = {
  healthy: "healthy",
  warning: "attention",
  attention: "failed",
  inactive: "inactive",
  "never-run": "inactive",
  running: "running",
};

/**
 * Reuses src/operations/imports/preconditions.ts — the SAME pure check
 * runSourceNowAction re-runs server-side before actually executing — so the
 * capability shown here can never drift from what the action will actually
 * allow. Never a second, independently-maintained copy of this logic.
 */
const CAPABILITY_LABEL: Record<SourcePreconditionFailure, string> = {
  source_inactive: "Cannot run — inactive",
  source_not_registered: "No registered adapter",
  source_environment_blocked: "Development only",
  source_not_configured: "Configuration incomplete",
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

/** Only ever true for a value this admin area itself wrote via src/operations/retailers/url.ts, which accepts nothing but http(s) — checked again here anyway before ever rendering it as a link, never trusting stored data by itself. */
function isSafeHttpUrl(value: string): boolean {
  return value.startsWith("https://") || value.startsWith("http://");
}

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
 * Scheduling columns (Scheduling / Interval / Next Scheduled Run / Last
 * Claimed) are READ-ONLY DISPLAY for every admin, sourced from
 * supabase/migrations/0010_source_scheduling.sql. "Last Claimed" is the
 * scheduler's own CLAIM time (src/operations/scheduler/claim.ts), not when
 * the resulting import itself started or finished.
 *
 * "Manage Schedule" is the one MUTABLE column: it shows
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
      <table className="w-full min-w-[2100px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-ink-500">
            <th scope="col" className="py-2 pr-4 font-medium">Source</th>
            <th scope="col" className="py-2 pr-4 font-medium">Marketplace</th>
            <th scope="col" className="py-2 pr-4 font-medium">Root URL</th>
            <th scope="col" className="py-2 pr-4 font-medium">Status</th>
            <th scope="col" className="py-2 pr-4 font-medium">Health</th>
            <th scope="col" className="py-2 pr-4 font-medium">Last Run</th>
            <th scope="col" className="py-2 pr-4 font-medium">Last Success</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Total Runs</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Failed Runs</th>
            <th scope="col" className="py-2 pr-4 font-medium">Scheduling</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Interval</th>
            <th scope="col" className="py-2 pr-4 font-medium">Next Scheduled Run</th>
            <th scope="col" className="py-2 pr-4 font-medium">Last Claimed</th>
            <th scope="col" className="py-2 pr-4 font-medium">Manage Schedule</th>
            <th scope="col" className="py-2 font-medium">Actions</th>
          </tr>
        </thead>
        <tbody>
          {sources.map((source) => {
            const capabilityFailure = checkSourcePreconditions({
              isActive: source.isActive,
              slug: source.slug,
            });
            const schedulingCapability = getDynamicSchedulingCapability({ slug: source.slug, sourceType: source.sourceType });

            return (
              <tr key={source.sourceId} className="border-b border-line/60 align-top last:border-0 hover:bg-canvas/60">
                <td className="py-2.5 pr-4">
                  <Link
                    href={`/admin/imports?source=${encodeURIComponent(source.slug)}`}
                    className="font-semibold text-ink-900 hover:text-brand-600"
                  >
                    {source.name}
                  </Link>
                  <p className="text-xs text-ink-500">{SOURCE_TYPE_LABEL[source.sourceType] ?? source.sourceType}</p>
                </td>
                <td className="py-2.5 pr-4 text-ink-500">{source.marketplaceName ?? "—"}</td>
                <td className="max-w-56 truncate py-2.5 pr-4 text-xs text-ink-500">
                  {source.rootUrl ? (
                    isSafeHttpUrl(source.rootUrl) ? (
                      <a
                        href={source.rootUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="truncate hover:text-brand-600 hover:underline"
                      >
                        {source.rootUrl}
                      </a>
                    ) : (
                      source.rootUrl
                    )
                  ) : (
                    "—"
                  )}
                </td>
                <td className="py-2.5 pr-4">
                  <span className={source.isActive ? "font-medium text-save-600" : "font-medium text-ink-400"}>
                    {source.isActive ? "Active" : "Inactive"}
                  </span>
                </td>
                <td className="py-2.5 pr-4">
                  <Badge tone={statusBadgeTone(HEALTH_STATUS_KEY[source.health])}>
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
                    {source.scheduling.scheduleEnabled ? "Enabled" : "Disabled"}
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
                  {source.sourceType === WEB_CRAWL_SOURCE_TYPE ? (
                    source.rootUrl ? (
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap gap-1.5">
                          <ManageSourceButton
                            sourceId={source.sourceId}
                            sourceName={source.name}
                            isActive={source.isActive}
                            rootUrl={source.rootUrl}
                          />
                          <DiscoverSiteButton sourceId={source.sourceId} sourceName={source.name} />
                        </div>
                        <FindDealPagesButton sourceId={source.sourceId} sourceName={source.name} />

                        <details className="pt-0.5">
                          <summary className="cursor-pointer text-[11px] font-semibold text-ink-500">Advanced ▾</summary>
                          <div className="mt-1.5 space-y-1.5">
                            <AddWatchUrlForm sourceId={source.sourceId} />
                            <CollectProductsButton sourceId={source.sourceId} sourceName={source.name} />
                            <Link
                              href={`/admin/sources/${source.sourceId}/discovery`}
                              className="block text-[11px] font-semibold text-brand-600 underline"
                            >
                              View Discovered Pages
                            </Link>
                          </div>
                        </details>
                      </div>
                    ) : (
                      <p className="max-w-40 text-[11px] text-ink-400">Configuration incomplete</p>
                    )
                  ) : capabilityFailure === null ? (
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
