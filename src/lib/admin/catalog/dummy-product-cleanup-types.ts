/**
 * State shapes for the admin-only "Clean Up Test Products" panel
 * (/admin/products). Mirrors this codebase's existing action-state
 * convention (e.g. category-reconciliation-types.ts) — an "idle" state the
 * panel starts in, an "ok" state carrying the result, and an "error" state
 * for an unexpected failure.
 *
 * Deliberately does NOT import anything from src/ingestion/dummy-product-cleanup.ts
 * (a "server-only" module) — this file is imported by the client component
 * DummyProductCleanupPanel.tsx, and pulling a server-only module into that
 * import graph breaks the client build (same reason
 * category-reconciliation-types.ts keeps its own copy of
 * MATCH_SOURCE_LABELS instead of importing from category-backfill.ts).
 * Reason labels are plain strings by the time they reach this file/the
 * client — mapped from DummyProductReason to DUMMY_PRODUCT_REASON_LABELS
 * inside dummy-product-cleanup-actions.ts (server-only, "use server"),
 * never here.
 */

export interface DummyProductCleanupExample {
  productName: string;
  productSlug: string | null;
  /** Already human-readable reason labels — never fabricated, always derived from the actual match the scan made. */
  reasons: string[];
}

export interface DummyProductCleanupDryRunState {
  status: "idle" | "ok" | "error";
  scanned?: number;
  found?: number;
  examples?: DummyProductCleanupExample[];
  message?: string;
}

export interface DummyProductCleanupApplyState {
  status: "idle" | "ok" | "error";
  archived?: number;
  skipped?: number;
  message?: string;
}

export const IDLE_DUMMY_PRODUCT_CLEANUP_DRY_RUN_STATE: DummyProductCleanupDryRunState = { status: "idle" };
export const IDLE_DUMMY_PRODUCT_CLEANUP_APPLY_STATE: DummyProductCleanupApplyState = { status: "idle" };
