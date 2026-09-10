import { AdminCard } from "@/components/admin/ui/AdminCard";
import { Badge } from "@/components/ui/Badge";
import { statusBadgeTone } from "@/lib/admin/status-badge";
import { formatDateTime } from "@/lib/format";
import type { RecentImportRunsResult, SystemStatus } from "@/lib/admin/types";

const INGESTION_LABELS: Record<SystemStatus["ingestion"], string> = {
  healthy: "Healthy",
  "needs-attention": "Needs Attention",
  "in-progress": "In Progress",
  "no-runs-yet": "No Imports Yet",
  unavailable: "Unavailable",
};

const DEALS_LABELS: Record<SystemStatus["deals"], string> = {
  active: "Active",
  "no-active-deals": "No Active Deals",
  unavailable: "Unavailable",
};

const CLICK_LABELS: Record<SystemStatus["clickTracking"], string> = {
  operational: "Operational",
  unavailable: "Unavailable",
};

const SCHEDULER_LABELS: Record<SystemStatus["scheduler"], string> = {
  healthy: "Healthy",
  "needs-attention": "Needs Attention",
  unavailable: "Unavailable",
};

const INGESTION_STATUS_KEY: Record<SystemStatus["ingestion"], string> = {
  healthy: "healthy",
  "needs-attention": "attention",
  "in-progress": "running",
  "no-runs-yet": "inactive",
  unavailable: "not_configured",
};

const DEALS_STATUS_KEY: Record<SystemStatus["deals"], string> = {
  active: "active",
  "no-active-deals": "inactive",
  unavailable: "not_configured",
};

const CLICK_STATUS_KEY: Record<SystemStatus["clickTracking"], string> = {
  operational: "active",
  unavailable: "not_configured",
};

const SCHEDULER_STATUS_KEY: Record<SystemStatus["scheduler"], string> = {
  healthy: "healthy",
  "needs-attention": "attention",
  unavailable: "not_configured",
};

interface SystemStatusPanelProps {
  status: SystemStatus;
  recentImportRuns: RecentImportRunsResult;
}

/**
 * Simple dashboard summaries derived from data already fetched elsewhere —
 * NOT infrastructure monitoring, just what the current database already
 * shows (see src/lib/admin/dashboard.ts's deriveSystemStatus). Also doubles
 * as the "latest import status" section: the first row of
 * `recentImportRuns` (already ordered newest-first) IS the latest run
 * globally, so no separate query is needed for it.
 */
export function SystemStatusPanel({ status, recentImportRuns }: SystemStatusPanelProps) {
  const latestRun =
    recentImportRuns.status === "ok" ? (recentImportRuns.runs[0] ?? null) : null;

  return (
    <AdminCard title="System Status">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div>
          <dt className="text-xs text-ink-500">Ingestion</dt>
          <dd className="mt-1">
            <Badge tone={statusBadgeTone(INGESTION_STATUS_KEY[status.ingestion])}>
              {INGESTION_LABELS[status.ingestion]}
            </Badge>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-ink-500">Deal Engine</dt>
          <dd className="mt-1">
            <Badge tone={statusBadgeTone(DEALS_STATUS_KEY[status.deals])}>{DEALS_LABELS[status.deals]}</Badge>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-ink-500">Click Tracking</dt>
          <dd className="mt-1">
            <Badge tone={statusBadgeTone(CLICK_STATUS_KEY[status.clickTracking])}>
              {CLICK_LABELS[status.clickTracking]}
            </Badge>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-ink-500">Scheduler / Watcher</dt>
          <dd className="mt-1">
            <Badge tone={statusBadgeTone(SCHEDULER_STATUS_KEY[status.scheduler])}>
              {SCHEDULER_LABELS[status.scheduler]}
            </Badge>
          </dd>
        </div>
      </dl>

      <div className="mt-4 border-t border-line pt-3">
        <p className="text-xs text-ink-500">Latest Import</p>

        {recentImportRuns.status === "error" ? (
          <p className="mt-1 text-sm text-ink-300">Unavailable</p>
        ) : latestRun ? (
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-900">
            {latestRun.sourceName ?? "Unknown source"}
            <Badge tone={statusBadgeTone(latestRun.status)}>{latestRun.status}</Badge>
            <span className="text-ink-500">
              ({formatDateTime(latestRun.startedAt)}
              {latestRun.completedAt ? ` – ${formatDateTime(latestRun.completedAt)}` : ""})
            </span>
          </p>
        ) : (
          <p className="mt-1 text-sm text-ink-500">No imports have run yet.</p>
        )}
      </div>
    </AdminCard>
  );
}
