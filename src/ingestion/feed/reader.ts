/**
 * Format dispatch for the provider-neutral feed engine — the "FeedReader" in
 * the task's own diagram (raw feed file -> FeedReader -> raw rows). Pure and
 * dependency-free: takes already-decoded text plus a chosen format, never
 * touches a filesystem or a File/Blob object itself (that boundary belongs
 * to the caller — see src/operations/imports/feed-preview.ts, the only
 * place that reads an actual uploaded File).
 */

import { parseCsv, parseTsv } from "./csv";
import { parseJsonArray, parseNdjson } from "./json";
import { MAX_FEED_ROWS } from "./limits";
import type { FeedFormat, FeedParseResult } from "./types";

const EXTENSION_FORMAT_MAP: Record<string, FeedFormat> = {
  csv: "csv",
  tsv: "tsv",
  json: "json",
  ndjson: "ndjson",
  jsonl: "ndjson",
};

/** Best-effort format guess from a filename's extension. Returns null for anything unrecognized — never a silent default, since guessing the wrong delimiter/parser would corrupt every row. */
export function detectFeedFormat(filename: string): FeedFormat | null {
  const match = /\.([a-z0-9]+)$/i.exec(filename.trim());

  if (!match) {
    return null;
  }

  const extension = match[1].toLowerCase();

  return EXTENSION_FORMAT_MAP[extension] ?? null;
}

/**
 * Parses already-decoded feed text for a known format. Never throws: any
 * unexpected parser failure is caught and reported the same way a structural
 * parse error is.
 */
export function readFeedText(text: string, format: FeedFormat, maxRows: number = MAX_FEED_ROWS): FeedParseResult {
  try {
    switch (format) {
      case "csv": {
        const result = parseCsv(text, maxRows);

        return { ok: true, feed: { format, ...result } };
      }
      case "tsv": {
        const result = parseTsv(text, maxRows);

        return { ok: true, feed: { format, ...result } };
      }
      case "json": {
        const result = parseJsonArray(text, maxRows);

        return { ok: true, feed: { format, ...result } };
      }
      case "ndjson": {
        const result = parseNdjson(text, maxRows);

        return { ok: true, feed: { format, ...result } };
      }
      default: {
        const exhaustiveCheck: never = format;

        return { ok: false, error: `Unsupported feed format: ${exhaustiveCheck as string}` };
      }
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Unknown parse error" };
  }
}
