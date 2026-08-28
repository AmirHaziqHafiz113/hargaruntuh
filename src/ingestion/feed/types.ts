/**
 * Provider-neutral feed-file contracts — shared by every format parser
 * (csv.ts, json.ts) and consumed by reader.ts. Nothing here knows Shopee
 * exists; that translation starts one layer up, in
 * src/ingestion/adapters/shopee-my/feed/mapping.ts.
 *
 * Pure types only — no filesystem, no network.
 */

export type FeedFormat = "csv" | "tsv" | "json" | "ndjson";

/**
 * One data row from a parsed feed file, already shaped as a flat field map —
 * a raw record, not yet mapped to any logical schema. For CSV/TSV every
 * value is the exact string cell content (never trimmed — see csv.ts's own
 * doc for why). For JSON/NDJSON, values keep whatever type the source JSON
 * used (string, number, boolean, null).
 */
export interface FeedRow {
  /** 0-based index among ACCEPTED data rows only — header and malformed/blank rows are excluded from this count. */
  index: number;
  fields: Record<string, unknown>;
}

/** A row-level or file-level problem found while parsing. `row` is the 1-based physical line/record number in the source file, or null for a file-level problem (e.g. the file has no header, or is not valid JSON at all). */
export interface FeedParseError {
  row: number | null;
  message: string;
}

export interface ParsedFeed {
  format: FeedFormat;
  /** Column headers, in file order. For CSV/TSV, the literal header row. For JSON/NDJSON, the union of keys observed across parsed rows (first-seen order), since JSON records have no single authoritative header row. */
  headers: string[];
  rows: FeedRow[];
  errors: FeedParseError[];
  /** True when parsing stopped early because MAX_FEED_ROWS (limits.ts) was reached — the file may contain more data than `rows` shows. */
  truncated: boolean;
}

export type FeedParseResult = { ok: true; feed: ParsedFeed } | { ok: false; error: string };
