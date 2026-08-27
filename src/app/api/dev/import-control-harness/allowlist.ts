/**
 * Pure action allowlist for the dev-only import-control harness
 * (./route.ts). Kept in its own module, with no Supabase import, so it can
 * be unit tested without constructing a real client — route.ts itself
 * imports server-only repository functions at module scope.
 */

export const HARNESS_ACTIONS = [
  "setup-fresh",
  "setup-stale",
  "heartbeat",
  "worker-finish-success",
  "worker-finish-cancelled",
  "inspect",
  "cleanup",
] as const;

export type HarnessAction = (typeof HARNESS_ACTIONS)[number];

export function isHarnessAction(value: unknown): value is HarnessAction {
  return typeof value === "string" && (HARNESS_ACTIONS as readonly string[]).includes(value);
}

/** The four actions that operate on an existing run and therefore require a validated `runId`. */
export const HARNESS_ACTIONS_REQUIRING_RUN_ID: readonly HarnessAction[] = [
  "heartbeat",
  "worker-finish-success",
  "worker-finish-cancelled",
  "inspect",
];

export function actionRequiresRunId(action: HarnessAction): boolean {
  return HARNESS_ACTIONS_REQUIRING_RUN_ID.includes(action);
}
