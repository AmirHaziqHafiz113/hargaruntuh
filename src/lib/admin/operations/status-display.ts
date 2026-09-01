/**
 * Pure display mappings for /admin/operations — severity, event type, and
 * scheduler status → English label + Badge tone (task's own consistent
 * semantic badge system — src/components/ui/Badge.tsx's BadgeTone /
 * src/lib/admin/status-badge.ts's shared vocabulary). Matches every other
 * admin-facing status label in this codebase (src/lib/admin/imports/status-display.ts,
 * src/operations/monitoring/source-health.ts's OPERATIONAL_SOURCE_HEALTH_LABELS).
 */

import type { BadgeTone } from "@/components/ui/Badge";
import type { SchedulerStatus } from "@/operations/monitoring/scheduler-health";
import type { OperationalEventSeverity, OperationalEventType } from "@/operations/monitoring/types";

export interface SeverityDisplay {
  label: string;
  tone: BadgeTone;
}

export const SEVERITY_DISPLAY: Record<OperationalEventSeverity, SeverityDisplay> = {
  info: { label: "Info", tone: "neutral" },
  warning: { label: "Warning", tone: "warn" },
  error: { label: "Error", tone: "danger" },
  critical: { label: "Critical", tone: "danger" },
};

export const EVENT_TYPE_LABELS: Record<OperationalEventType, string> = {
  scheduler_tick_failed: "Scheduler Failed",
  source_import_failed: "Source Import Failed",
  source_import_stuck: "Import Stuck",
  source_recovered: "Source Recovered",
  source_not_configured: "Source Not Configured",
  deal_evaluation_failed: "Deal Evaluation Failed",
  social_publish_failed: "Social Publish Failed",
  notification_delivery_failed: "Notification Delivery Failed",
  social_candidate_generation_failed: "Social Candidate Generation Failed",
  social_publishing_recovered: "Social Publishing Recovered",
  retailer_discovery_failed: "Retailer Discovery Failed",
};

export interface SchedulerStatusDisplay {
  label: string;
  tone: BadgeTone;
}

export const SCHEDULER_STATUS_DISPLAY: Record<SchedulerStatus, SchedulerStatusDisplay> = {
  ok: { label: "Healthy", tone: "save" },
  failing: { label: "Failing Recently", tone: "danger" },
  down: { label: "Not Responding", tone: "danger" },
  unknown: { label: "Unknown", tone: "neutral" },
};
