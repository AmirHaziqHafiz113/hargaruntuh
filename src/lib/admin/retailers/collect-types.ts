/**
 * View models for the "Collect Products" action
 * (src/lib/admin/retailers/collect-actions.ts) — Phase 4's manual first
 * real import (task item 6).
 */

export interface CollectProductsSummary {
  pagesChecked: number;
  confirmedProducts: number;
  priceObservable: number;
  skippedNoPrice: number;
  extractionFailures: number;
  errors: number;
  ingested: number;
  qualityFlagged: boolean;
  qualityReason: string | null;
}

export type CollectProductsActionState =
  | { status: "idle" }
  | { status: "ok"; summary: CollectProductsSummary }
  | { status: "error"; message: string };

export const IDLE_COLLECT_PRODUCTS_STATE: CollectProductsActionState = { status: "idle" };
