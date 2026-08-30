/**
 * View models for /admin/operations. Pure types only — no database, no
 * network. Reuses OperationalEventType/SchedulerStatus/OperationalSourceHealthStatus
 * from the monitoring engine's own type modules rather than redeclaring the
 * same unions, mirroring src/lib/admin/social/types.ts's own split.
 */

import type { OperationalEventSeverity, OperationalEventType } from "@/operations/monitoring/types";
import type { SchedulerStatus } from "@/operations/monitoring/scheduler-health";
import type { OperationalSourceHealthStatus } from "@/operations/monitoring/source-health";

export const ADMIN_OPERATIONAL_SEVERITY_FILTERS = ["all", "info", "warning", "error", "critical"] as const;
export type AdminOperationalSeverityFilter = (typeof ADMIN_OPERATIONAL_SEVERITY_FILTERS)[number];

export const ADMIN_OPERATIONAL_EVENT_TYPE_FILTERS = [
  "all",
  "scheduler_tick_failed",
  "source_import_failed",
  "source_import_stuck",
  "source_recovered",
  "source_not_configured",
  "deal_evaluation_failed",
  "social_publish_failed",
  "notification_delivery_failed",
  "social_candidate_generation_failed",
  "social_publishing_recovered",
] as const;
export type AdminOperationalEventTypeFilter = (typeof ADMIN_OPERATIONAL_EVENT_TYPE_FILTERS)[number];

export const ADMIN_OPERATIONAL_ACK_FILTERS = ["all", "unacknowledged", "acknowledged"] as const;
export type AdminOperationalAckFilter = (typeof ADMIN_OPERATIONAL_ACK_FILTERS)[number];

export const ADMIN_OPERATIONAL_TIME_RANGE_FILTERS = ["all", "24h", "7d", "30d"] as const;
export type AdminOperationalTimeRangeFilter = (typeof ADMIN_OPERATIONAL_TIME_RANGE_FILTERS)[number];

export const ADMIN_OPERATIONAL_SORT_MODES = ["newest", "oldest", "severity"] as const;
export type AdminOperationalSort = (typeof ADMIN_OPERATIONAL_SORT_MODES)[number];
export const DEFAULT_ADMIN_OPERATIONAL_SORT: AdminOperationalSort = "newest";

export const ADMIN_OPERATIONAL_PAGE_SIZE = 25;
export const ADMIN_OPERATIONAL_PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

export interface AdminOperationalEventFilters {
  /** Trimmed, whitespace-collapsed, length-capped. Matches summary or source name — see queries.ts's bounded-candidate search. */
  query: string;
  severity: AdminOperationalSeverityFilter;
  eventType: AdminOperationalEventTypeFilter;
  sourceId?: string;
  acknowledged: AdminOperationalAckFilter;
  timeRange: AdminOperationalTimeRangeFilter;
  sort: AdminOperationalSort;
  page: number;
  /** One of ADMIN_OPERATIONAL_PAGE_SIZE_OPTIONS. */
  pageSize: number;
}

export interface AdminOperationalEventRow {
  id: string;
  eventType: OperationalEventType;
  severity: OperationalEventSeverity;
  sourceId: string | null;
  sourceName: string | null;
  importRunId: string | null;
  summary: string;
  metadata: Record<string, string | number | boolean | null>;
  occurredAt: string;
  acknowledgedAt: string | null;
}

export type AdminOperationalEventsPageResult =
  | {
      status: "ok";
      events: AdminOperationalEventRow[];
      page: number;
      pageSize: number;
      total: number;
      totalPages: number;
    }
  | { status: "error" };

export interface AdminSchedulerHealthView {
  status: SchedulerStatus;
  lastTickAt: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastFailureSummary: string | null;
  sourcesChecked: number;
  sourcesDue: number;
  sourcesClaimed: number;
  sourcesStarted: number;
  sourcesSucceeded: number;
  sourcesFailed: number;
  sourcesCancelled: number;
  sourcesBusy: number;
  sourcesNotRunnable: number;
  errorsCount: number;
}

export interface AdminSourceHealthRow {
  sourceId: string;
  sourceName: string;
  sourceSlug: string;
  health: OperationalSourceHealthStatus;
  lastSuccessAt: string | null;
  lastAttemptedAt: string | null;
  lastFailureAt: string | null;
  nextRunAt: string | null;
  currentRunningImportRunId: string | null;
  scheduleEnabled: boolean;
}

export type AdminSourceHealthResult = { status: "ok"; sources: AdminSourceHealthRow[] } | { status: "error" };

export interface AdminOperationsSummary {
  schedulerStatus: SchedulerStatus;
  sourcesHealthy: number;
  sourcesRequiringAttention: number;
  importsFailed24h: number;
  stuckOrRunningImports: number;
  unacknowledgedCritical: number;
}

export type AdminOperationsSummaryResult = { status: "ok"; summary: AdminOperationsSummary } | { status: "error" };

/** Result of an /admin/operations server action, surfaced via `useActionState` — same shape as src/lib/admin/social/types.ts's SocialActionState. */
export type AdminOperationsActionState =
  | { status: "idle" }
  | { status: "ok"; acknowledgedCount?: number }
  | { status: "error"; message: string };
export const IDLE_OPERATIONS_ACTION_STATE: AdminOperationsActionState = { status: "idle" };
