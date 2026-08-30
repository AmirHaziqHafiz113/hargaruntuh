/**
 * The ONE status -> Badge tone lookup every admin page reads from — task's
 * own "Create a consistent semantic badge system... Do not assign status
 * colors independently on every page" instruction. Pure, no React import,
 * safe to use from any admin component or test.
 *
 * Vocabulary (task's own grouping):
 *   save   (green)  — active / healthy / connected / published / approved / succeeded / valid / configured
 *   warn   (amber)  — attention / pending review / scheduled / candidate / refresh needed / busy
 *   danger (red)    — failed / rejected / stale / disconnected / expired / error
 *   info   (blue)   — running / publishing / claimed / started
 *   neutral (gray)  — inactive / draft / cancelled / not configured / unknown / disabled
 *
 * Unknown statuses default to `neutral` rather than throwing — a new status
 * value appearing before this table is updated should degrade to "plain
 * gray badge", never crash a page.
 */

import type { BadgeTone } from "@/components/ui/Badge";

const TONE_BY_STATUS: Record<string, BadgeTone> = {
  // save (green)
  active: "save",
  healthy: "save",
  connected: "save",
  published: "save",
  approved: "save",
  succeeded: "save",
  success: "save",
  ok: "save",
  valid: "save",
  configured: "save",
  enabled: "save",
  automated: "save",

  // warn (amber)
  attention: "warn",
  pending_review: "warn",
  pending: "warn",
  scheduled: "warn",
  candidate: "warn",
  refresh_needed: "warn",
  busy: "warn",
  retry_pending: "warn",

  // danger (red)
  failed: "danger",
  rejected: "danger",
  stale: "danger",
  disconnected: "danger",
  not_connected: "danger",
  expired: "danger",
  error: "danger",
  not_runnable: "danger",
  denied: "danger",

  // info (blue)
  running: "info",
  publishing: "info",
  claimed: "info",
  started: "info",
  checked: "info",

  // neutral (gray)
  inactive: "neutral",
  draft: "neutral",
  cancelled: "neutral",
  not_configured: "neutral",
  unknown: "neutral",
  disabled: "neutral",
  manual: "neutral",
  queued: "neutral",
};

export function statusBadgeTone(status: string): BadgeTone {
  return TONE_BY_STATUS[status] ?? "neutral";
}
