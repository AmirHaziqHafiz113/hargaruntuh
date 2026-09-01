/**
 * View model for the "Add Watch URL" admin action
 * (src/lib/admin/retailers/watch-url-actions.ts). Pure types only — no
 * database.
 */

export type AddWatchUrlActionState =
  | { status: "idle" }
  | { status: "ok"; created: boolean; promoted: boolean }
  | { status: "error"; message: string };

export const IDLE_ADD_WATCH_URL_STATE: AddWatchUrlActionState = { status: "idle" };
