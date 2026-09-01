/**
 * View models for the "Manage" retailer panel (Part C/D/K) — edit source
 * details, deactivate/reactivate, and watch-target disable/reactivate.
 * Same idle/ok/error shape as every other useActionState-driven admin
 * action in this codebase.
 */

export type UpdateRetailerActionState =
  | { status: "idle" }
  | { status: "ok"; message: string }
  | { status: "error"; message: string };

export const IDLE_UPDATE_RETAILER_STATE: UpdateRetailerActionState = { status: "idle" };

export type SetRetailerActiveActionState =
  | { status: "idle" }
  | { status: "ok"; message: string }
  | { status: "error"; message: string };

export const IDLE_SET_RETAILER_ACTIVE_STATE: SetRetailerActiveActionState = { status: "idle" };

export type WatchTargetActionState =
  | { status: "idle" }
  | { status: "ok"; message: string }
  | { status: "error"; message: string };

export const IDLE_WATCH_TARGET_ACTION_STATE: WatchTargetActionState = { status: "idle" };
