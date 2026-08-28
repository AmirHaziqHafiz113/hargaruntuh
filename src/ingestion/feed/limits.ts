/**
 * Safety limits for the feed-import preview pipeline (src/ingestion/feed/,
 * src/ingestion/adapters/shopee-my/feed/, src/operations/imports/feed-preview.ts).
 *
 * This pipeline is PREVIEW-ONLY — see the task it shipped under: no file is
 * ever persisted, no ingestion run is created, nothing is written to the
 * database. These limits exist to keep an admin-uploaded file cheap to parse
 * in-memory on a single Worker request, not to size a production ingestion
 * pipeline (which does not exist yet — see src/ingestion/adapters/shopee-my's
 * own "Phase 1, no live acquisition" doc).
 */

/** Rejected outright above this size — matches next.config.ts's serverActions.bodySizeLimit headroom. */
export const MAX_FEED_FILE_BYTES = 5 * 1024 * 1024;

/** Parsing stops (and the result is marked `truncated`) after this many data rows, regardless of format. */
export const MAX_FEED_ROWS = 2000;

/** How many parsed/normalized rows the admin preview UI actually renders — see FeedPreviewSummary for the full counts. */
export const MAX_PREVIEW_ROWS = 50;

/** How many file-level/row-level parse errors are surfaced to the admin — avoids a pathological file flooding the response. */
export const MAX_PARSE_ERRORS_SHOWN = 20;
