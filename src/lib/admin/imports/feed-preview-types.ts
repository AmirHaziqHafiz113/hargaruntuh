/**
 * View models for /admin/imports/feed-preview — the admin-only,
 * preview-only Shopee feed upload workflow (see src/operations/imports/feed-preview.ts
 * for the orchestration that produces these, and src/ingestion/feed/ +
 * src/ingestion/adapters/shopee-my/feed/ for the parsing/mapping/dry-run
 * engine underneath).
 *
 * Pure types only — no database, no network, no filesystem. Every field here
 * is safe to serialize back to the browser: no raw file bytes, no file-system
 * paths, nothing beyond a small, capped preview of the admin's own upload.
 */

import type { ShopeeFeedLogicalField } from "@/ingestion/adapters/shopee-my/feed";
import type { FeedFormat } from "@/ingestion/feed";
import type { ValidationIssue } from "@/ingestion/types";

export const FEED_FORMAT_OPTIONS = ["csv", "tsv", "json", "ndjson"] as const;

export interface FeedParseErrorView {
  row: number | null;
  message: string;
}

// -----------------------------------------------------------------------------
// Step 1: detect headers (src/lib/admin/imports/feed-preview-actions.ts's
// detectFeedHeadersAction)
// -----------------------------------------------------------------------------

export interface FeedHeadersOkState {
  status: "ok";
  format: FeedFormat;
  fileName: string;
  headers: string[];
  /** Rows that parsed cleanly into the expected shape — excludes blank/malformed rows, which are reported in `parseErrors` instead. */
  parsedRowCount: number;
  /** True when parsing stopped early at the row-count safety limit — the file may hold more data than `parsedRowCount` shows. */
  truncated: boolean;
  parseErrorCount: number;
  parseErrors: FeedParseErrorView[];
}

export type FeedHeadersActionState = { status: "idle" } | FeedHeadersOkState | { status: "error"; message: string };

export const IDLE_FEED_HEADERS_STATE: FeedHeadersActionState = { status: "idle" };

// -----------------------------------------------------------------------------
// Step 2: map columns + preview (previewFeedAction)
// -----------------------------------------------------------------------------

export interface MappingIssueView {
  field: ShopeeFeedLogicalField | null;
  message: string;
}

export interface FeedPreviewRowView {
  index: number;
  outcome: "accepted" | "rejected";
  reason?: "normalize_failed" | "validation_failed";
  message?: string;
  issues?: ValidationIssue[];
  identity?: string;
  /** A safe, small subset of the normalized listing — never the full record, matching the same whitelisting convention src/ingestion/ingest.ts's listingSnapshot() already uses for stored diagnostics. */
  normalized?: {
    title: string;
    externalProductId: string;
    externalMerchantId: string;
    externalVariantId: string;
    currentPrice: number;
    currency: string;
  };
}

export interface FeedPreviewSummaryView {
  totalRows: number;
  accepted: number;
  rejected: number;
  duplicateIdentityGroupCount: number;
  duplicateRowCount: number;
  variantGroupCount: number;
  missingRequiredFieldRows: number;
  malformedUrlRows: number;
  malformedPriceRows: number;
}

export interface FeedPreviewOkState {
  status: "ok";
  format: FeedFormat;
  fileName: string;
  /** Non-empty only when the supplied mapping itself is incomplete/invalid — in that case `summary`/`rows` below are empty and no dry-run was attempted. */
  mappingIssues: MappingIssueView[];
  summary: FeedPreviewSummaryView;
  /** Capped at MAX_PREVIEW_ROWS (src/ingestion/feed/limits.ts) — `summary` reflects the FULL parsed file, this list does not. */
  rows: FeedPreviewRowView[];
  parseErrorCount: number;
  parseErrors: FeedParseErrorView[];
}

export type FeedPreviewActionState = { status: "idle" } | FeedPreviewOkState | { status: "error"; message: string };

export const IDLE_FEED_PREVIEW_STATE: FeedPreviewActionState = { status: "idle" };
