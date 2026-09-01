/**
 * Shared contracts for the operational monitoring foundation
 * (src/operations/monitoring/*, supabase/migrations/0015_operational_monitoring.sql).
 * Pure types only — no database, no network. Safe to import from anywhere.
 */

/**
 * The full, closed set this foundation defines — matches the
 * `operational_events_event_type_check` constraint exactly (migration
 * 0015, widened by 0016/0017/0020 as new writers were added).
 * 'social_publish_failed'/'notification_delivery_failed' have no writer yet
 * (no publisher/sender exists in this codebase today), but are declared now
 * so a future writer needs no migration of its own.
 */
export const OPERATIONAL_EVENT_TYPES = [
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
  "retailer_discovery_failed",
] as const;

export type OperationalEventType = (typeof OPERATIONAL_EVENT_TYPES)[number];

export const OPERATIONAL_EVENT_SEVERITIES = ["info", "warning", "error", "critical"] as const;

export type OperationalEventSeverity = (typeof OPERATIONAL_EVENT_SEVERITIES)[number];

/**
 * Single source of truth for "how bad is this severity, numerically" —
 * mirrored exactly by `operational_events_severity_rank_check` (migration
 * 0015) and written alongside `severity` on every insert
 * (repository.ts's insertOperationalEvent). Exists ONLY so /admin/operations
 * can `order by severity_rank desc` at the database level; plain
 * alphabetical order on the `severity` text column does not match this
 * ranking (info/warning would sort adjacent to critical/error).
 */
export const SEVERITY_RANK: Record<OperationalEventSeverity, number> = {
  info: 1,
  warning: 2,
  error: 3,
  critical: 4,
};

/**
 * The default severity for each event type — a caller MAY override (see
 * RecordOperationalEventInput), but every wired call site in this task uses
 * the default, so this is the actual source of truth for "how bad is X".
 *
 * scheduler_tick_failed is 'critical': the scheduler failing outright means
 * NOTHING is being imported at all, not just one source. source_recovered
 * is 'info': a positive/neutral resolution event, not a problem report.
 */
export const DEFAULT_EVENT_SEVERITY: Record<OperationalEventType, OperationalEventSeverity> = {
  scheduler_tick_failed: "critical",
  source_import_failed: "error",
  source_import_stuck: "warning",
  source_recovered: "info",
  source_not_configured: "warning",
  deal_evaluation_failed: "warning",
  social_publish_failed: "warning",
  notification_delivery_failed: "warning",
  /** Same tier as deal_evaluation_failed — a secondary automation failing (task's own framing) is worth an admin's attention, never the same severity as the core scheduler/import pipeline breaking outright. */
  social_candidate_generation_failed: "warning",
  /** Same tier as source_recovered — a positive/neutral resolution event, not a problem report. */
  social_publishing_recovered: "info",
  /** Same tier as source_import_failed — a discovery run failing outright (e.g. robots.txt unreachable) is worth an admin's attention but is not, on its own, the whole ingestion pipeline breaking. */
  retailer_discovery_failed: "warning",
};

/** A safe, JSON-serializable, already-sanitized value — see sanitize.ts for how metadata gets here. */
export type SafeMetadataValue = string | number | boolean | null;

export type SafeMetadata = Record<string, SafeMetadataValue>;

/** One row as read back from `operational_events`. */
export interface OperationalEvent {
  id: string;
  eventType: OperationalEventType;
  severity: OperationalEventSeverity;
  sourceId: string | null;
  importRunId: string | null;
  summary: string;
  metadata: SafeMetadata;
  occurredAt: string;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
}

/**
 * What a caller supplies to recordOperationalEvent() — deliberately NOT the
 * full OperationalEvent shape (id/occurredAt/acknowledged* are never
 * caller-supplied). `metadata` is raw, UNSANITIZED input — sanitize.ts is
 * what makes it safe before it ever reaches the database.
 */
export interface RecordOperationalEventInput {
  eventType: OperationalEventType;
  /** Defaults to DEFAULT_EVENT_SEVERITY[eventType] when omitted. */
  severity?: OperationalEventSeverity;
  sourceId?: string | null;
  importRunId?: string | null;
  /** Already human-readable; still passed through sanitize.ts's length cap. Never build this by interpolating a raw error message/stack trace — see sanitize.ts's own doc. */
  summary: string;
  /** Raw, unsanitized — see sanitize.ts. Omit entirely rather than passing `{}`. */
  metadata?: Record<string, unknown>;
}

export interface RecordOperationalEventResult {
  /** False whenever the event was skipped — either by dedup policy, or because recording itself failed (best-effort: a storage failure NEVER throws, NEVER fails the caller's own job). */
  recorded: boolean;
}
