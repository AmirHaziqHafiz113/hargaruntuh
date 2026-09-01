/**
 * View model for the "Inspect Watch Page" admin action
 * (src/lib/admin/watcher/diagnostic-actions.ts). Ephemeral, read-only
 * display data only — the underlying WatchPageDiagnosticResult
 * (src/watcher/inspect-watch-page.ts) is never persisted.
 */

import type { WatchPageDiagnosticResult } from "@/watcher/inspect-watch-page";

export type WatchPageDiagnosticActionState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "ok"; result: WatchPageDiagnosticResult };

export const IDLE_WATCH_PAGE_DIAGNOSTIC_STATE: WatchPageDiagnosticActionState = { status: "idle" };
