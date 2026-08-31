/**
 * View models for the "Preview Products" action
 * (src/lib/admin/retailers/preview-actions.ts). Pure types only — no
 * database. Every row here is READ-ONLY, ephemeral preview data — nothing
 * behind this ever gets persisted.
 *
 * Terminology matches the collector's own separated concerns (task item
 * 14): Product confirmation, current price / availability, and WHICH
 * extraction strategy produced the row are three independent columns, not
 * one collapsed "Extraction: Confirmed/Not Confirmed" flag — a confirmed,
 * out-of-stock product now shows "Product: Confirmed / Price: Unavailable
 * / Availability: Out of Stock" instead of "Extraction Failed".
 */

export interface AdminProductPreviewRow {
  discoveredPageId: string;
  pageUrl: string;
  /** `monitored` = a confirmed/probable product with no observable price right now — tracked, not a failure, not yet ingestible. */
  status: "ok" | "monitored" | "fetch_failed" | "extraction_failed" | "validation_failed";

  /** Discovery's own URL-only classification (discovery/classify.ts) — shown ALONGSIDE the product outcome below, never replaced by it. */
  discoveryPageType: string;
  discoveryConfidence: number;

  productOutcome: "confirmed_product" | "probable_product" | "not_product";
  confirmationConfidence: number;
  confirmationEvidence: string[];

  priceObservable: boolean;
  currentPrice: number | null;
  referencePrice: number | null;
  currency: string | null;
  priceReason: string;

  title: string | null;
  /** The externalProductId that would be used for identity — SKU when present, otherwise the normalized canonical/page URL. */
  identity: string | null;
  sku: string | null;
  availability: string | null;
  extractionMethod: string | null;

  /** True only when this row meets isRetailerProductIngestionReady() — informational only; Phase 3 never actually ingests it. */
  ingestionReady: boolean;

  /** Set only for a non-"ok"/"monitored" row — a short, safe reason (never a raw fetch error or stack trace). */
  message: string | null;
}

export interface PreviewProductsSummary {
  /** How many `page_type: 'product'` pages exist for this source in total — may exceed `previewedCount` when the batch limit was reached. */
  totalEligiblePages: number;
  previewedCount: number;
  confirmedCount: number;
  probableCount: number;
  /** Of `previewedCount`, how many are ready for Phase 4 ingestion later (confirmed + observable price) — informational only. */
  ingestionReadyCount: number;
}

export type PreviewProductsActionState =
  | { status: "idle" }
  | { status: "ok"; rows: AdminProductPreviewRow[]; summary: PreviewProductsSummary }
  | { status: "error"; message: string };

export const IDLE_PREVIEW_PRODUCTS_STATE: PreviewProductsActionState = { status: "idle" };
