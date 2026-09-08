/**
 * State shapes for the admin-only Product Category Reconciliation panel
 * (/admin/products). Mirrors this codebase's existing action-state
 * convention (e.g. scan-types.ts, watch-url-types.ts) — an "idle" state the
 * panel starts in, an "ok" state carrying the result, and an "error" state
 * for an unexpected failure.
 */

/** Human-readable label for CategoryBackfillMatchSource (src/ingestion/category-backfill.ts) — shown in the admin UI so a mapping's provenance is never a mystery. */
export const MATCH_SOURCE_LABELS: Record<string, string> = {
  "product-name": "title rule",
  "brand-name": "title rule (brand + name)",
  "listing-title": "title rule (listing title)",
};

export interface CategoryReconciliationExample {
  productName: string;
  categoryName: string;
  /** e.g. "title rule" — see MATCH_SOURCE_LABELS. Never fabricated; always derived from the actual match the resolver made. */
  source: string;
}

export interface CategoryReconciliationDryRunState {
  status: "idle" | "ok" | "error";
  /** Products that already have a category assigned — display context only, never touched by Apply. */
  alreadyCategorized?: number;
  scanned?: number;
  matched?: number;
  unmatched?: number;
  examples?: CategoryReconciliationExample[];
  message?: string;
}

export interface CategoryReconciliationApplyState {
  status: "idle" | "ok" | "error";
  updated?: number;
  skipped?: number;
  stillUncategorized?: number;
  message?: string;
}

export const IDLE_CATEGORY_RECONCILIATION_DRY_RUN_STATE: CategoryReconciliationDryRunState = { status: "idle" };
export const IDLE_CATEGORY_RECONCILIATION_APPLY_STATE: CategoryReconciliationApplyState = { status: "idle" };
