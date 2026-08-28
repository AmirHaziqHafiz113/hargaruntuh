/**
 * View models for /admin/alerts. Pure types only — no database, no network.
 * Reuses PriceAlertStatus/PriceAlertTriggerMode/AdminAlertAction from the
 * alert engine's own type modules (src/alerts/types.ts, src/alerts/
 * lifecycle.ts — both explicitly documented as safe to import anywhere)
 * rather than redeclaring the same unions, mirroring the exact split
 * established by src/lib/admin/social/types.ts.
 */

import type { AdminAlertAction } from "@/alerts/lifecycle";
import type { PriceAlertStatus, PriceAlertTriggerMode } from "@/alerts/types";

export const ADMIN_ALERT_STATUS_FILTERS = [
  "all",
  "pending_confirmation",
  "active",
  "triggered",
  "paused",
  "unsubscribed",
] as const;
export type AdminAlertStatusFilter = (typeof ADMIN_ALERT_STATUS_FILTERS)[number];

export const ADMIN_ALERT_TRIGGER_MODE_FILTERS = ["all", "target_price", "any_price_drop", "new_all_time_low"] as const;
export type AdminAlertTriggerModeFilter = (typeof ADMIN_ALERT_TRIGGER_MODE_FILTERS)[number];

/**
 * "marketplace" is included because a LISTING-specific alert has one;
 * "target-price" sort is included because it is a plain top-level column
 * (unlike a nested product name, which would hit the same PostgREST
 * embedded-order limitation already documented in
 * src/lib/admin/social/types.ts — this alert list has the identical
 * limitation and the identical reason to skip a product-name sort).
 */
export const ADMIN_ALERT_SORT_MODES = ["newest", "oldest", "recently-triggered", "target-price"] as const;
export type AdminAlertSort = (typeof ADMIN_ALERT_SORT_MODES)[number];
export const DEFAULT_ADMIN_ALERT_SORT: AdminAlertSort = "newest";

export const ADMIN_ALERT_PAGE_SIZE = 25;
export const ADMIN_ALERT_PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

export interface AdminAlertFilters {
  /** Trimmed, whitespace-collapsed, length-capped. Matches product title or (masked/exact) email — see queries.ts's search strategy. */
  query: string;
  status: AdminAlertStatusFilter;
  triggerMode: AdminAlertTriggerModeFilter;
  marketplaceSlug?: string;
  sort: AdminAlertSort;
  page: number;
  /** One of ADMIN_ALERT_PAGE_SIZE_OPTIONS. */
  pageSize: number;
}

export interface AdminAlertRow {
  id: string;
  /** Masked by default (e.g. "f***@gmail.com") — see src/alerts/email.ts's maskEmail. The full address is available only via a deliberate detail lookup, never the main table. */
  maskedEmail: string;
  productName: string;
  productSlug: string | null;
  /** Null for a product-level alert. */
  marketplaceName: string | null;
  marketplaceSlug: string | null;
  triggerMode: PriceAlertTriggerMode;
  targetPrice: number | null;
  status: PriceAlertStatus;
  createdAt: string;
  confirmedAt: string | null;
  lastTriggeredAt: string | null;
}

export type AdminAlertPageResult =
  | {
      status: "ok";
      alerts: AdminAlertRow[];
      page: number;
      pageSize: number;
      total: number;
      totalPages: number;
    }
  | { status: "error" };

export interface AdminAlertSummary {
  pendingConfirmation: number;
  active: number;
  triggeredEvents: number;
  unsubscribed: number;
  /** price_alert_events rows still awaiting delivery (status = 'pending' or 'failed') — the "Failed/pending notifications" summary this task asks for. */
  pendingNotifications: number;
}

export type AdminAlertSummaryResult = { status: "ok"; summary: AdminAlertSummary } | { status: "error" };

export type { AdminAlertAction };

/** Result of an alert admin server action, surfaced via `useActionState` — same shape as src/lib/admin/social/types.ts's SocialActionState. */
export type AlertActionState = { status: "idle" } | { status: "ok" } | { status: "error"; message: string };
export const IDLE_ALERT_ACTION_STATE: AlertActionState = { status: "idle" };

/** Result of the explicit "reveal full email" detail action — see src/lib/admin/alerts/actions.ts's revealAlertEmail and this task's own "require an explicit detail view rather than exposing it in the main table" rule. */
export type RevealEmailState = { status: "idle" } | { status: "ok"; email: string } | { status: "error"; message: string };
export const IDLE_REVEAL_EMAIL_STATE: RevealEmailState = { status: "idle" };
