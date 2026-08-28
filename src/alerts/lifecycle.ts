/**
 * Pure state-machine logic for price alerts. No database, no clock —
 * src/alerts/service.ts and src/lib/admin/alerts/{queries,actions}.ts hold
 * the Supabase-touching counterparts, mirroring the exact split already
 * established by src/social/lifecycle.ts.
 *
 * -----------------------------------------------------------------------------
 * Lifecycle
 * -----------------------------------------------------------------------------
 *   pending_confirmation --confirm--> active
 *   active --pause--> paused
 *   paused --resume--> active
 *   active --trigger (target_price only)--> triggered
 *   pending_confirmation/active/paused/triggered --unsubscribe--> unsubscribed
 *
 * `triggered` is a TERMINAL state reachable only by `target_price` mode: a
 * target once met is a one-shot goal achieved, not a recurring watch. An
 * `any_price_drop`/`new_all_time_low` alert stays `active` after firing —
 * it is a repeating watch by nature (a product can drop, or hit a new low,
 * more than once over its life) — see src/alerts/evaluate-service.ts, which
 * updates `last_triggered_at` without ever moving those two modes to
 * `triggered`. There is no "resume from triggered": once a target is met,
 * re-arming the same alert is a deliberately out-of-scope future feature,
 * not silently offered here.
 *
 * `confirm`/`trigger` are system/token-driven (src/alerts/service.ts,
 * evaluate-service.ts), not admin actions — ADMIN_ALERT_ACTIONS below is the
 * narrower subset an admin may actually invoke from /admin/alerts.
 */

import type { PriceAlertStatus } from "./types";

export const ADMIN_ALERT_ACTIONS = ["pause", "resume", "unsubscribe"] as const;
export type AdminAlertAction = (typeof ADMIN_ALERT_ACTIONS)[number];

interface Transition {
  from: readonly PriceAlertStatus[];
  to: PriceAlertStatus;
}

const ADMIN_TRANSITIONS: Record<AdminAlertAction, Transition> = {
  pause: { from: ["active"], to: "paused" },
  resume: { from: ["paused"], to: "active" },
  unsubscribe: { from: ["pending_confirmation", "active", "paused", "triggered"], to: "unsubscribed" },
};

/** Every admin action legal for an alert currently in `status` — the single source of truth both the table's buttons and the server actions' own re-check (src/lib/admin/alerts/actions.ts) read from. */
export function getAvailableAdminAlertActions(status: PriceAlertStatus): AdminAlertAction[] {
  return ADMIN_ALERT_ACTIONS.filter((action) => ADMIN_TRANSITIONS[action].from.includes(status));
}

export function isAdminAlertActionAllowed(status: PriceAlertStatus, action: AdminAlertAction): boolean {
  return getAvailableAdminAlertActions(status).includes(action);
}

export function nextStatusForAdminAlertAction(action: AdminAlertAction): PriceAlertStatus {
  return ADMIN_TRANSITIONS[action].to;
}

/** A token-driven confirm is legal from pending_confirmation only — confirming an already-active, paused, triggered, or unsubscribed alert is never a valid transition (see service.ts's confirmPriceAlert, which treats anything else as "generic invalid/expired"). */
export function isConfirmable(status: PriceAlertStatus): boolean {
  return status === "pending_confirmation";
}

/** Unsubscribe (the PUBLIC token-driven route, not the admin action above) is legal from every status except the already-terminal unsubscribed — repeat visits are a safe no-op there, never an error. */
export function isUnsubscribable(status: PriceAlertStatus): boolean {
  return status !== "unsubscribed";
}
