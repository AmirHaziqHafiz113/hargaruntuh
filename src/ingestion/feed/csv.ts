/**
 * Delimiter-separated (CSV/TSV) feed parsing.
 *
 * Hand-rolled rather than a dependency: this project has no CSV library
 * today (see package.json) and the RFC 4180 subset needed here — quoted
 * fields, escaped `""`, embedded delimiters/newlines inside quotes, CRLF and
 * bare-LF line endings — is small enough not to justify adding one. Pure and
 * dependency-free: no filesystem, no network. Operates on an already-decoded
 * `string`, never on bytes, so callers own BOM stripping (see
 * `stripBom` below) and text decoding.
 *
 * Field values are never trimmed here — an embedded leading/trailing space
 * inside a data cell may be meaningful, and this module has no way to know.
 * Only the HEADER row is trimmed, since header whitespace is never
 * meaningful to a column-name match.
 */

import type { FeedParseError, FeedRow } from "./types";

/** Strips a UTF-8 BOM (U+FEFF) if present at the very start of the text. */
export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Tokenizes delimiter-separated text into raw records (arrays of field
 * strings), honoring RFC 4180 quoting: a field wrapped in `"..."` may
 * contain the delimiter or a newline literally, and `""` inside a quoted
 * field is a literal `"`. CR is treated as a line-ending character (both
 * `\r\n` and bare `\r` are normalized to a record break) except when it
 * appears inside a quoted field, where it is kept verbatim.
 *
 * A trailing empty record produced only by a final newline is dropped — it
 * is an artifact of the file ending in `\n`, not a blank data row.
 *
 * Returns the tokenized records plus a single error if the text ends while
 * still inside an open quote (an unterminated quoted field) — in that case
 * the dangling partial record is NOT included in `records`, since its
 * content cannot be trusted.
 */
function tokenize(text: string, delimiter: string): { records: string[][]; error: FeedParseError | null } {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let inQuotes = false;
  let sawAnyContentInRecord = false;
  const length = text.length;

  for (let i = 0; i < length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
      sawAnyContentInRecord = true;
      continue;
    }

    if (ch === delimiter) {
      record.push(field);
      field = "";
      sawAnyContentInRecord = true;
      continue;
    }

    if (ch === "\r") {
      continue;
    }

    if (ch === "\n") {
      record.push(field);
      records.push(record);
      record = [];
      field = "";
      sawAnyContentInRecord = false;
      continue;
    }

    field += ch;
    sawAnyContentInRecord = true;
  }

  if (inQuotes) {
    return {
      records,
      error: { row: records.length + 1, message: "Unterminated quoted field" },
    };
  }

  // Flush the final record, unless it's a pure artifact of a trailing newline
  // (no delimiter seen, no content, field empty).
  if (field.length > 0 || record.length > 0 || sawAnyContentInRecord) {
    record.push(field);
    records.push(record);
  }

  return { records, error: null };
}

/** True when a raw record represents a genuinely blank line — a single empty field, nothing else. */
function isBlankRecord(record: string[]): boolean {
  return record.length === 1 && record[0].length === 0;
}

export interface ParseDelimitedResult {
  headers: string[];
  rows: FeedRow[];
  errors: FeedParseError[];
  truncated: boolean;
}

/**
 * Parses delimiter-separated text into headers + rows, enforcing `maxRows`
 * accepted data rows (further rows are simply not read — `truncated: true`
 * signals more data exists). A row whose field count does not match the
 * header count is reported as a malformed-row error and skipped, never
 * silently padded or truncated to fit.
 */
export function parseDelimited(text: string, delimiter: string, maxRows: number): ParseDelimitedResult {
  const withoutBom = stripBom(text);
  const { records, error } = tokenize(withoutBom, delimiter);
  const errors: FeedParseError[] = [];

  if (error) {
    errors.push(error);
  }

  if (records.length === 0) {
    return { headers: [], rows: [], errors: [{ row: null, message: "File has no header row" }, ...errors], truncated: false };
  }

  const headers = records[0].map((header) => header.trim());
  const rows: FeedRow[] = [];
  let truncated = false;

  for (let recordIndex = 1; recordIndex < records.length; recordIndex += 1) {
    const record = records[recordIndex];
    const physicalRow = recordIndex + 1;

    if (isBlankRecord(record)) {
      continue;
    }

    if (record.length !== headers.length) {
      errors.push({
        row: physicalRow,
        message: `Expected ${headers.length} column(s), found ${record.length}`,
      });
      continue;
    }

    if (rows.length >= maxRows) {
      truncated = true;
      break;
    }

    const fields: Record<string, unknown> = {};

    headers.forEach((header, columnIndex) => {
      fields[header] = record[columnIndex];
    });

    rows.push({ index: rows.length, fields });
  }

  return { headers, rows, errors, truncated };
}

export function parseCsv(text: string, maxRows: number): ParseDelimitedResult {
  return parseDelimited(text, ",", maxRows);
}

export function parseTsv(text: string, maxRows: number): ParseDelimitedResult {
  return parseDelimited(text, "\t", maxRows);
}
