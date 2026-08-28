/**
 * JSON-array and NDJSON (newline-delimited JSON) feed parsing.
 *
 * Pure and dependency-free: uses only the built-in `JSON.parse`, no XML/YAML,
 * no arbitrary code execution (JSON.parse never evaluates functions/getters
 * the way `eval` or a YAML parser with custom tags could). Operates on an
 * already-decoded `string`; callers own BOM stripping/text decoding.
 */

import { stripBom } from "./csv";
import type { FeedParseError, FeedRow } from "./types";

/** Cap on how many distinct keys are tracked for the union-of-keys header list, so one wildly irregular record can't blow up the preview UI. */
const MAX_HEADER_KEYS = 200;

export interface ParseJsonResult {
  headers: string[];
  rows: FeedRow[];
  errors: FeedParseError[];
  truncated: boolean;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Accumulates headers in first-seen order across rows, capped at MAX_HEADER_KEYS. */
function collectHeaders(headers: string[], seen: Set<string>, fields: Record<string, unknown>): void {
  for (const key of Object.keys(fields)) {
    if (seen.has(key) || seen.size >= MAX_HEADER_KEYS) {
      continue;
    }

    seen.add(key);
    headers.push(key);
  }
}

/**
 * Parses a JSON document expected to be a top-level array of record objects.
 * A top-level value that is not an array — or an array element that is not
 * itself an object — is reported as an error rather than guessed at; this
 * format does not support a single bare object as "one row".
 */
export function parseJsonArray(text: string, maxRows: number): ParseJsonResult {
  const withoutBom = stripBom(text);
  let parsed: unknown;

  try {
    parsed = JSON.parse(withoutBom);
  } catch (error) {
    return {
      headers: [],
      rows: [],
      errors: [{ row: null, message: `Invalid JSON: ${error instanceof Error ? error.message : "parse error"}` }],
      truncated: false,
    };
  }

  if (!Array.isArray(parsed)) {
    return {
      headers: [],
      rows: [],
      errors: [{ row: null, message: "Expected a top-level JSON array of records" }],
      truncated: false,
    };
  }

  const headers: string[] = [];
  const seen = new Set<string>();
  const rows: FeedRow[] = [];
  const errors: FeedParseError[] = [];
  let truncated = false;

  for (let sourceIndex = 0; sourceIndex < parsed.length; sourceIndex += 1) {
    const element = parsed[sourceIndex];

    if (!isPlainRecord(element)) {
      errors.push({ row: sourceIndex + 1, message: "Array element is not a JSON object" });
      continue;
    }

    if (rows.length >= maxRows) {
      truncated = true;
      break;
    }

    collectHeaders(headers, seen, element);
    rows.push({ index: rows.length, fields: element });
  }

  return { headers, rows, errors, truncated };
}

/**
 * Parses newline-delimited JSON: one JSON object per non-blank line. A line
 * that fails to parse, or parses to something other than an object, is
 * reported as a malformed-row error and skipped — it never aborts the whole
 * file the way a single JSON-array syntax error does, since NDJSON lines are
 * independent by design.
 */
export function parseNdjson(text: string, maxRows: number): ParseJsonResult {
  const withoutBom = stripBom(text);
  const lines = withoutBom.split(/\r\n|\r|\n/);

  const headers: string[] = [];
  const seen = new Set<string>();
  const rows: FeedRow[] = [];
  const errors: FeedParseError[] = [];
  let truncated = false;

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];

    if (line.trim().length === 0) {
      continue;
    }

    if (rows.length >= maxRows) {
      truncated = true;
      break;
    }

    let parsed: unknown;

    try {
      parsed = JSON.parse(line);
    } catch {
      errors.push({ row: lineIndex + 1, message: "Invalid JSON on this line" });
      continue;
    }

    if (!isPlainRecord(parsed)) {
      errors.push({ row: lineIndex + 1, message: "Line is not a JSON object" });
      continue;
    }

    collectHeaders(headers, seen, parsed);
    rows.push({ index: rows.length, fields: parsed });
  }

  return { headers, rows, errors, truncated };
}
