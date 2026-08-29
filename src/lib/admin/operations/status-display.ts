/**
 * Pure display mappings for /admin/operations — severity, event type, and
 * scheduler status → Malay label + badge tone. Matches every other
 * admin-facing status label in this codebase (src/lib/admin/imports/status-display.ts,
 * src/operations/monitoring/source-health.ts's OPERATIONAL_SOURCE_HEALTH_LABELS).
 */

import type { SchedulerStatus } from "@/operations/monitoring/scheduler-health";
import type { OperationalEventSeverity, OperationalEventType } from "@/operations/monitoring/types";

export type OperationsBadgeTone = "brand" | "neutral" | "save" | "warn" | "custom";

export interface SeverityDisplay {
  label: string;
  tone: OperationsBadgeTone;
  className?: string;
}

export const SEVERITY_DISPLAY: Record<OperationalEventSeverity, SeverityDisplay> = {
  info: { label: "Info", tone: "neutral" },
  warning: { label: "Amaran", tone: "warn" },
  error: { label: "Ralat", tone: "custom", className: "bg-orange-50 text-orange-700 ring-orange-200" },
  critical: { label: "Kritikal", tone: "custom", className: "bg-red-50 text-red-700 ring-red-200" },
};

export const EVENT_TYPE_LABELS: Record<OperationalEventType, string> = {
  scheduler_tick_failed: "Penjadual Gagal",
  source_import_failed: "Import Sumber Gagal",
  source_import_stuck: "Import Tersekat",
  source_recovered: "Sumber Dipulihkan",
  source_not_configured: "Sumber Belum Dikonfigurasi",
  deal_evaluation_failed: "Penilaian Tawaran Gagal",
  social_publish_failed: "Penerbitan Sosial Gagal",
  notification_delivery_failed: "Penghantaran Notifikasi Gagal",
  social_candidate_generation_failed: "Penjanaan Calon Sosial Gagal",
};

export interface SchedulerStatusDisplay {
  label: string;
  tone: OperationsBadgeTone;
  className?: string;
}

export const SCHEDULER_STATUS_DISPLAY: Record<SchedulerStatus, SchedulerStatusDisplay> = {
  ok: { label: "Sihat", tone: "save" },
  failing: { label: "Gagal Baru-baru Ini", tone: "custom", className: "bg-red-50 text-red-700 ring-red-200" },
  down: { label: "Tidak Bertindak Balas", tone: "custom", className: "bg-red-50 text-red-700 ring-red-200" },
  unknown: { label: "Belum Diketahui", tone: "neutral" },
};
