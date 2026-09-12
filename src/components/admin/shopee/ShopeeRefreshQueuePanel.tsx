"use client";

/**
 * "Shopee Refresh Queue" admin section (task section 15). Read-only:
 * shows what the Shopee Priority Refresh Scheduler has already decided
 * (from the last cron tick's DB-only pass) — this panel itself never
 * fetches Shopee, never calls DeepSeek/Tavily, and never triggers a
 * refresh directly. The actual capture still only ever happens through
 * the existing browser-extension flow elsewhere on this page.
 */

import { useMemo, useState } from "react";

import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { formatDateTime } from "@/lib/format";
import type { ShopeeRefreshQueueRow, ShopeeRefreshQueueViewData } from "@/lib/admin/shopee/refresh-queue-view";
import type { ShopeeRefreshPriority } from "@/config/shopee-refresh-policy";

import { useShopeeRefreshRunner } from "./useShopeeRefreshRunner";
import type { ShopeeRefreshJob, ShopeeRefreshJobStatus } from "./shopee-refresh-queue-controller";

type FilterValue = "all" | ShopeeRefreshPriority | "pending" | "claimed" | "needs_action";

const FILTERS: Array<{ value: FilterValue; label: string }> = [
  { value: "all", label: "All" },
  { value: "P1", label: "P1" },
  { value: "P2", label: "P2" },
  { value: "P3", label: "P3" },
  { value: "P4", label: "P4" },
  { value: "pending", label: "Pending" },
  { value: "claimed", label: "Claimed" },
  { value: "needs_action", label: "Needs Action" },
];

const PRIORITY_TONE: Record<ShopeeRefreshPriority, BadgeTone> = { P1: "danger", P2: "warn", P3: "info", P4: "neutral" };

const QUEUE_STATUS_LABEL: Record<ShopeeRefreshQueueRow["queueStatus"], string> = {
  idle: "Refresh Due",
  pending: "Queued for Browser Refresh",
  claimed: "Browser Refresh In Progress",
  user_action_required: "Manual Action Required",
};

const QUEUE_STATUS_TONE: Record<ShopeeRefreshQueueRow["queueStatus"], BadgeTone> = {
  idle: "neutral",
  pending: "warn",
  claimed: "info",
  user_action_required: "danger",
};

function matchesFilter(row: ShopeeRefreshQueueRow, filter: FilterValue): boolean {
  if (filter === "all") return true;
  if (filter === "pending") return row.queueStatus === "pending";
  if (filter === "claimed") return row.queueStatus === "claimed";
  if (filter === "needs_action") return row.queueStatus === "user_action_required";

  return row.priority === filter;
}

function KpiCard({ label, value, tone }: { label: string; value: string; tone?: BadgeTone }) {
  const toneClass =
    tone === "danger" ? "text-danger-600" : tone === "warn" ? "text-warn-600" : tone === "info" ? "text-info-600" : "text-ink-900";

  return (
    <div className="rounded-lg border border-line bg-canvas p-3">
      <p className="text-xs text-ink-500">{label}</p>
      <p className={`mt-1 text-lg font-bold tabular-nums ${toneClass}`}>{value}</p>
    </div>
  );
}

function metricLabel(metric: { status: "ok"; value: number } | { status: "error" }): string {
  return metric.status === "ok" ? String(metric.value) : "—";
}

const JOB_STATUS_ICON: Record<ShopeeRefreshJobStatus, string> = {
  PENDING: "○",
  RESOLVING: "→",
  CAPTURING: "→",
  ANALYZING: "→",
  DONE: "✓",
  FAILED: "✗",
  LOGIN_REQUIRED: "⚠",
};

function jobDisplayName(job: ShopeeRefreshJob): string {
  return job.title ?? job.productUrl ?? job.listingId;
}

/**
 * "Start Refresh Queue" runner (task sections 3/4/12): one button claims a
 * bounded batch and processes it sequentially through the extension — the
 * admin never opens/finds products manually. Concurrency is always 1 (the
 * controller's own runLoop guarantee); this component only renders whatever
 * state that loop reports.
 */
function ShopeeRefreshRunnerControls() {
  const runner = useShopeeRefreshRunner();

  const total = runner.jobs.length;
  const completed = runner.jobs.filter((job) => job.status === "DONE").length;
  const failed = runner.jobs.filter((job) => job.status === "FAILED").length;
  const needsAction = runner.jobs.filter((job) => job.status === "LOGIN_REQUIRED").length;
  const currentJob = runner.jobs.find((job) => job.queueId === runner.currentJobId) ?? null;

  return (
    <div className="space-y-3 rounded-lg border border-line bg-canvas p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-ink-900">Shopee Refresh</p>
          {total > 0 ? (
            <p className="text-xs text-ink-500">
              {completed + failed + needsAction} / {total} completed
              {currentJob ? ` — Current: ${jobDisplayName(currentJob)}` : ""}
            </p>
          ) : (
            <p className="text-xs text-ink-500">
              Claims a batch of due listings and processes them one at a time through the browser extension.
            </p>
          )}
        </div>

        <div className="flex gap-2">
          {runner.processing || runner.claiming ? (
            <button
              type="button"
              onClick={runner.stopAfterCurrent}
              disabled={runner.paused || runner.claiming}
              className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-ink-700 hover:bg-surface disabled:opacity-50"
            >
              {runner.claiming ? "Starting…" : runner.paused ? "Stopping…" : "Stop After Current Item"}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void runner.start()}
              // Double-click safety (task section 6): disabled the instant
              // claiming/processing starts — the controller's own start()
              // guard (state.claiming || state.processing) is the
              // authoritative protection; this disables the button as
              // early as possible too, so a second click can't even reach
              // that guard in the common case.
              disabled={runner.claiming || runner.processing}
              className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Start Refresh Queue
            </button>
          )}
        </div>
      </div>

      {runner.extensionStatus === "NOT_CONNECTED" && (
        <p className="text-xs text-danger-600">
          Cheapskit Shopee Capture extension is not installed or enabled — install/enable it, then try again.
        </p>
      )}

      {total > 0 && (
        <ul className="space-y-1 text-xs">
          {runner.jobs.map((job) => (
            <li key={job.queueId} className="flex items-center gap-2 text-ink-700">
              <span
                className={
                  job.status === "DONE"
                    ? "text-save-600"
                    : job.status === "FAILED" || job.status === "LOGIN_REQUIRED"
                      ? "text-danger-600"
                      : "text-ink-400"
                }
              >
                {JOB_STATUS_ICON[job.status]}
              </span>
              <span className="truncate">{jobDisplayName(job)}</span>
              {job.error && <span className="text-ink-400">— {job.error}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface ShopeeRefreshQueuePanelProps {
  data: ShopeeRefreshQueueViewData;
}

export function ShopeeRefreshQueuePanel({ data }: ShopeeRefreshQueuePanelProps) {
  const [filter, setFilter] = useState<FilterValue>("all");

  const visibleRows = useMemo(() => data.rows.filter((row) => matchesFilter(row, filter)), [data.rows, filter]);

  return (
    <div className="space-y-4 rounded-xl border border-line bg-surface p-5">
      <div>
        <h2 className="text-sm font-semibold text-ink-900">Shopee Refresh Queue</h2>
        <p className="mt-1 text-xs text-ink-500">
          Which Shopee listings the scheduler has decided are due, and why — the browser extension is still what
          actually captures fresh prices. Cost when idle: DB reads only. DeepSeek/Tavily/Shopee network calls are
          zero here; they only happen once the browser extension processes a queued item.
        </p>
      </div>

      <ShopeeRefreshRunnerControls />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <KpiCard label="Due Now" value={metricLabel(data.kpis.dueNow)} tone="warn" />
        <KpiCard label="Pending" value={metricLabel(data.kpis.pending)} tone="warn" />
        <KpiCard label="Claimed" value={metricLabel(data.kpis.claimed)} tone="info" />
        <KpiCard label="User Action Required" value={metricLabel(data.kpis.userActionRequired)} tone="danger" />
        <KpiCard label="Completed Today" value={metricLabel(data.kpis.completedToday)} />
      </div>

      <div className="flex flex-wrap gap-1.5">
        {FILTERS.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => setFilter(option.value)}
            className={`rounded-full px-3 py-1 text-xs font-semibold ${
              filter === option.value ? "bg-brand-600 text-white" : "border border-line text-ink-600 hover:bg-canvas"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>

      {visibleRows.length === 0 ? (
        <p className="text-xs text-ink-500">No listings match this filter.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[880px] text-left text-sm">
            <thead>
              <tr className="border-b border-line text-xs text-ink-500">
                <th scope="col" className="py-2 pr-4 font-medium">Product</th>
                <th scope="col" className="py-2 pr-4 font-medium">Priority</th>
                <th scope="col" className="py-2 pr-4 font-medium">Reason</th>
                <th scope="col" className="py-2 pr-4 font-medium">Last Observed</th>
                <th scope="col" className="py-2 pr-4 font-medium">Next Refresh</th>
                <th scope="col" className="py-2 pr-4 font-medium">Queue Status</th>
                <th scope="col" className="py-2 pr-4 font-medium">Failures</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => (
                <tr key={row.listingId} className="border-b border-line/60 text-xs">
                  <td className="max-w-56 truncate py-2 pr-4 text-ink-900">{row.productName}</td>
                  <td className="py-2 pr-4">
                    <Badge tone={PRIORITY_TONE[row.priority]}>{row.priority}</Badge>
                  </td>
                  <td className="py-2 pr-4 text-ink-500">{row.reason}</td>
                  <td className="py-2 pr-4 text-ink-500">{row.lastSeenAt ? formatDateTime(row.lastSeenAt) : "Never"}</td>
                  <td className="py-2 pr-4 text-ink-500">{formatDateTime(row.nextRefreshAt)}</td>
                  <td className="py-2 pr-4">
                    <Badge tone={QUEUE_STATUS_TONE[row.queueStatus]}>{QUEUE_STATUS_LABEL[row.queueStatus]}</Badge>
                  </td>
                  <td className="py-2 pr-4 tabular-nums text-ink-500">{row.failureCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
