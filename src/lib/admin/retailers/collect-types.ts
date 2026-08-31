/**
 * View models for the "Collect Products" action
 * (src/lib/admin/retailers/collect-actions.ts).
 *
 * The action only ever QUEUES a manual collection now — the actual
 * collection runs asynchronously in the background (see
 * src/operations/scheduler/run-queued-manual-collections.ts) — so this
 * state carries an `importRunId` to link to, never a synchronous summary.
 * Progress and the final outcome are shown via the existing /admin/imports
 * run detail page, never a second reporting surface here.
 */

export type CollectProductsActionState =
  | { status: "idle" }
  | { status: "queued"; importRunId: string }
  | { status: "already_queued"; importRunId: string }
  | { status: "error"; message: string };

export const IDLE_COLLECT_PRODUCTS_STATE: CollectProductsActionState = { status: "idle" };
