/**
 * Orchestration for the admin-only Shopee feed-preview workflow
 * (/admin/imports/feed-preview): the ONLY place in this task that reads an
 * actual uploaded `File`. Everything downstream of `await file.text()` is
 * pure, dependency-free logic (src/ingestion/feed/,
 * src/ingestion/adapters/shopee-my/feed/) that never sees a File/Blob at
 * all -- see those modules' own docs.
 *
 * PREVIEW ONLY, by design:
 *  - the uploaded file is read into memory for this one request and
 *    discarded; it is never written to disk, object storage, or any
 *    database column.
 *  - no import_runs row is created, no price_history is written, no
 *    deal evaluation runs, no source scheduling changes -- this module never
 *    imports supabaseAdmin or runIngestion().
 *  - no live Shopee request of any kind -- the only input is the admin's own
 *    uploaded file.
 *
 * Deliberately does NOT import requireAdmin() itself -- same split as
 * run-source.ts: the caller (src/lib/admin/imports/feed-preview-actions.ts)
 * owns authentication, this module owns execution only.
 *
 * Server-only: reads a File's bytes via file.text(), which this project
 * reserves to server-side code for this workflow (see the module doc on the
 * Server Action for why: an admin-only, POST-only entry point).
 */

import "server-only";

import { analyzeShopeeFeedRows } from "@/ingestion/adapters/shopee-my/feed/dry-run";
import {
  validateShopeeFeedMapping,
  type ShopeeFeedColumnMapping,
} from "@/ingestion/adapters/shopee-my/feed/mapping";
import { detectFeedFormat, readFeedText } from "@/ingestion/feed";
import { MAX_FEED_FILE_BYTES, MAX_FEED_ROWS, MAX_PARSE_ERRORS_SHOWN, MAX_PREVIEW_ROWS } from "@/ingestion/feed/limits";
import type { FeedFormat, FeedParseError, ParsedFeed } from "@/ingestion/feed/types";
import type {
  FeedHeadersActionState,
  FeedPreviewActionState,
  FeedPreviewRowView,
  FeedPreviewSummaryView,
} from "@/lib/admin/imports/feed-preview-types";

const SUPPORTED_FORMATS = ["csv", "tsv", "json", "ndjson"] as const;

function isSupportedFormat(value: string): value is FeedFormat {
  return (SUPPORTED_FORMATS as readonly string[]).includes(value);
}

/** Display-only -- never used to construct a filesystem path (this module never touches the filesystem at all). Strips path separators and control characters so a crafted name can't spoof a path-like string in the UI. */
function sanitizeFileNameForDisplay(name: string): string {
  let sanitized = "";

  for (const char of name) {
    const code = char.codePointAt(0) ?? 0;
    const isPathSeparator = char === "/" || char === "\\";
    const isControlChar = code < 32 || code === 127;

    sanitized += isPathSeparator || isControlChar ? "_" : char;
  }

  const trimmed = sanitized.trim();

  return trimmed.length > 0 ? trimmed.slice(0, 200) : "(unnamed file)";
}

function toParseErrorView(errors: FeedParseError[]): FeedParseError[] {
  return errors.slice(0, MAX_PARSE_ERRORS_SHOWN);
}

interface ReadFile {
  ok: true;
  format: FeedFormat;
  fileName: string;
  text: string;
}

interface ReadFileError {
  ok: false;
  message: string;
}

/**
 * Common upload-safety gate for both actions below: size limit, extension
 * whitelist (never a guessed format -- see detectFeedFormat's own doc), and
 * UTF-8 decoding. file.size is checked BEFORE file.text() is ever
 * called, so an oversized upload is rejected without decoding its full
 * contents.
 */
async function readUploadedFeedFile(file: File, requestedFormat: string | null): Promise<ReadFile | ReadFileError> {
  const fileName = sanitizeFileNameForDisplay(file.name);

  if (file.size === 0) {
    return { ok: false, message: "Fail kosong." };
  }

  if (file.size > MAX_FEED_FILE_BYTES) {
    return {
      ok: false,
      message: `Fail terlalu besar. Had maksimum ialah ${Math.floor(MAX_FEED_FILE_BYTES / (1024 * 1024))}MB.`,
    };
  }

  const format =
    requestedFormat !== null && isSupportedFormat(requestedFormat) ? requestedFormat : detectFeedFormat(file.name);

  if (format === null) {
    return { ok: false, message: "Format fail tidak disokong. Guna CSV, TSV, JSON atau NDJSON." };
  }

  let text: string;

  try {
    text = await file.text();
  } catch {
    return { ok: false, message: "Fail tidak dapat dibaca." };
  }

  return { ok: true, format, fileName, text };
}

function parseUploadedFeed(
  text: string,
  format: FeedFormat
): { ok: true; feed: ParsedFeed } | { ok: false; message: string } {
  const parsed = readFeedText(text, format, MAX_FEED_ROWS);

  if (!parsed.ok) {
    return { ok: false, message: parsed.error };
  }

  return { ok: true, feed: parsed.feed };
}

/** Step 1: upload + parse only, to discover headers for the mapping UI. Re-parses fully on every call rather than caching anything server-side -- see the module doc's "never persisted" guarantee. */
export async function detectFeedHeaders(file: File, requestedFormat: string | null): Promise<FeedHeadersActionState> {
  const read = await readUploadedFeedFile(file, requestedFormat);

  if (!read.ok) {
    return { status: "error", message: read.message };
  }

  const parsed = parseUploadedFeed(read.text, read.format);

  if (!parsed.ok) {
    return { status: "error", message: parsed.message };
  }

  return {
    status: "ok",
    format: read.format,
    fileName: read.fileName,
    headers: parsed.feed.headers,
    parsedRowCount: parsed.feed.rows.length,
    truncated: parsed.feed.truncated,
    parseErrorCount: parsed.feed.errors.length,
    parseErrors: toParseErrorView(parsed.feed.errors),
  };
}

function emptySummary(totalRows: number): FeedPreviewSummaryView {
  return {
    totalRows,
    accepted: 0,
    rejected: 0,
    duplicateIdentityGroupCount: 0,
    duplicateRowCount: 0,
    variantGroupCount: 0,
    missingRequiredFieldRows: 0,
    malformedUrlRows: 0,
    malformedPriceRows: 0,
  };
}

/** Step 2: upload + parse + validate the mapping + dry-run analysis, capped to a small preview. */
export async function runFeedPreview(
  file: File,
  requestedFormat: string | null,
  mapping: ShopeeFeedColumnMapping
): Promise<FeedPreviewActionState> {
  const read = await readUploadedFeedFile(file, requestedFormat);

  if (!read.ok) {
    return { status: "error", message: read.message };
  }

  const parsed = parseUploadedFeed(read.text, read.format);

  if (!parsed.ok) {
    return { status: "error", message: parsed.message };
  }

  const mappingValidation = validateShopeeFeedMapping(mapping, parsed.feed.headers);

  if (!mappingValidation.ok) {
    return {
      status: "ok",
      format: read.format,
      fileName: read.fileName,
      mappingIssues: mappingValidation.issues,
      summary: emptySummary(parsed.feed.rows.length),
      rows: [],
      parseErrorCount: parsed.feed.errors.length,
      parseErrors: toParseErrorView(parsed.feed.errors),
    };
  }

  const analysis = analyzeShopeeFeedRows(parsed.feed.rows, mapping);

  const summary: FeedPreviewSummaryView = {
    totalRows: analysis.summary.totalRows,
    accepted: analysis.summary.accepted,
    rejected: analysis.summary.rejected,
    duplicateIdentityGroupCount: analysis.summary.duplicateIdentities.length,
    duplicateRowCount: analysis.summary.duplicateIdentities.reduce((sum, group) => sum + group.rowIndices.length - 1, 0),
    variantGroupCount: analysis.summary.variantGroups.length,
    missingRequiredFieldRows: analysis.summary.missingRequiredFieldRows,
    malformedUrlRows: analysis.summary.malformedUrlRows,
    malformedPriceRows: analysis.summary.malformedPriceRows,
  };

  const rows: FeedPreviewRowView[] = analysis.rows.slice(0, MAX_PREVIEW_ROWS).map((outcome) => ({
    index: outcome.index,
    outcome: outcome.outcome,
    reason: outcome.reason,
    message: outcome.message,
    issues: outcome.issues,
    identity: outcome.identity,
    normalized: outcome.listing
      ? {
          title: outcome.listing.title,
          externalProductId: outcome.listing.externalProductId,
          externalMerchantId: outcome.listing.externalMerchantId,
          externalVariantId: outcome.listing.externalVariantId,
          currentPrice: outcome.listing.currentPrice,
          currency: outcome.listing.currency,
        }
      : undefined,
  }));

  return {
    status: "ok",
    format: read.format,
    fileName: read.fileName,
    mappingIssues: [],
    summary,
    rows,
    parseErrorCount: parsed.feed.errors.length,
    parseErrors: toParseErrorView(parsed.feed.errors),
  };
}
