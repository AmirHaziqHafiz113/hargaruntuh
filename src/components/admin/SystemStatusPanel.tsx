import { cn } from "@/lib/utils";
import { formatDateTime } from "@/lib/format";
import type { RecentImportRunsResult, SystemStatus } from "@/lib/admin/types";

const INGESTION_LABELS: Record<SystemStatus["ingestion"], string> = {
  healthy: "Sihat",
  "needs-attention": "Perlu Perhatian",
  "in-progress": "Sedang Berjalan",
  "no-runs-yet": "Belum Ada Import",
  unavailable: "Tidak Tersedia",
};

const DEALS_LABELS: Record<SystemStatus["deals"], string> = {
  active: "Aktif",
  "no-active-deals": "Tiada Deal Aktif",
  unavailable: "Tidak Tersedia",
};

const CLICK_LABELS: Record<SystemStatus["clickTracking"], string> = {
  operational: "Beroperasi",
  unavailable: "Tidak Tersedia",
};

const GOOD_TONE = "text-save-600";
const WARN_TONE = "text-amber-700";
const NEUTRAL_TONE = "text-ink-500";
const UNAVAILABLE_TONE = "text-ink-300";

const INGESTION_TONE: Record<SystemStatus["ingestion"], string> = {
  healthy: GOOD_TONE,
  "needs-attention": WARN_TONE,
  "in-progress": WARN_TONE,
  "no-runs-yet": NEUTRAL_TONE,
  unavailable: UNAVAILABLE_TONE,
};

const DEALS_TONE: Record<SystemStatus["deals"], string> = {
  active: GOOD_TONE,
  "no-active-deals": NEUTRAL_TONE,
  unavailable: UNAVAILABLE_TONE,
};

const CLICK_TONE: Record<SystemStatus["clickTracking"], string> = {
  operational: GOOD_TONE,
  unavailable: UNAVAILABLE_TONE,
};

const RUN_STATUS_TONE: Record<string, string> = {
  succeeded: GOOD_TONE,
  failed: "text-red-600",
  cancelled: NEUTRAL_TONE,
  running: WARN_TONE,
  queued: NEUTRAL_TONE,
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
    <div className="rounded-xl border border-line bg-surface p-4">
      <h2 className="mb-3 text-sm font-semibold text-ink-900">Status Sistem</h2>

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <dt className="text-xs text-ink-500">Ingestion</dt>
          <dd className={cn("font-semibold", INGESTION_TONE[status.ingestion])}>
            {INGESTION_LABELS[status.ingestion]}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-ink-500">Deal</dt>
          <dd className={cn("font-semibold", DEALS_TONE[status.deals])}>
            {DEALS_LABELS[status.deals]}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-ink-500">Penjejakan Klik</dt>
          <dd className={cn("font-semibold", CLICK_TONE[status.clickTracking])}>
            {CLICK_LABELS[status.clickTracking]}
          </dd>
        </div>
      </dl>

      <div className="mt-4 border-t border-line pt-3">
        <p className="text-xs text-ink-500">Import Terkini</p>

        {recentImportRuns.status === "error" ? (
          <p className="mt-1 text-sm text-ink-300">Tidak tersedia</p>
        ) : latestRun ? (
          <p className="mt-1 text-sm text-ink-900">
            {latestRun.sourceName ?? "Sumber tidak diketahui"}{" — "}
            <span className={cn("font-medium", RUN_STATUS_TONE[latestRun.status] ?? "text-ink-700")}>
              {latestRun.status}
            </span>{" "}
            <span className="text-ink-500">
              ({formatDateTime(latestRun.startedAt)}
              {latestRun.completedAt ? ` – ${formatDateTime(latestRun.completedAt)}` : ""})
            </span>
          </p>
        ) : (
          <p className="mt-1 text-sm text-ink-500">Belum ada import dijalankan.</p>
        )}
      </div>
    </div>
  );
}
