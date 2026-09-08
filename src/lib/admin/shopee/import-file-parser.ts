/**
 * Shopee Bulk Intake — FILE IMPORT parser.
 *
 * Pure, framework-free, synchronous, no DOM/File API dependency (the caller
 * reads the File into a string via `File.text()` and hands the content
 * here) — trivially unit-testable and safe to run in any environment.
 *
 * This module ONLY converts an uploaded Shopee export (CSV/JSON/TXT) into
 * the SAME `affiliateUrl` shape the existing paste-textarea already
 * produces (see shopee-queue-controller.ts's `parseQueueInput`). It never
 * fetches anything, never calls Chrome capture, never talks to Tavily/
 * DeepSeek, and never decides whether a product qualifies as a deal — it
 * only prepares text for the EXISTING queue to process exactly as if it had
 * been pasted.
 *
 * "Do not execute or trust file contents": every value from the file is
 * treated as plain, untrusted text — parsed with `JSON.parse`/a hand-rolled
 * RFC4180-ish CSV reader (no `eval`, no template execution), and CSV/JSON
 * numeric-looking fields (Price, Sales, Commission) are HINTS only, never
 * fed into anything that decides a deal's actual price/availability — the
 * existing Chrome capture remains the sole authority for that (task
 * section 6).
 */

export interface ShopeeImportedRow {
  affiliateUrl: string;
  productUrl?: string;
  /** Only ever derived, as a PAIR with itemId, from Product Link's own `/product/{shopId}/{itemId}` (or canonical `-i.` ) shape — see extractShopeeIdentityHint. Never guessed from a bare numeric column; there is no "Shop Id" column in a real Shopee export to read this from directly. */
  shopId?: string;
  itemId?: string;
  itemName?: string;
  /** A HINT from the export file only — NEVER the authoritative current Shopee price (task section 6). The existing Chrome capture re-derives the real price for every item regardless of this value. */
  price?: number;
  shopName?: string;
  commissionRate?: string;
  commission?: string;
}

export type ShopeeImportFormat = "csv" | "json" | "txt" | "unknown";

export interface ShopeeImportParseResult {
  format: ShopeeImportFormat;
  /** Deduped, valid rows ready to enter the existing queue. */
  rows: ShopeeImportedRow[];
  /** Total candidate rows found in the file (CSV data rows / JSON array items / non-blank TXT lines). */
  detected: number;
  /** Rows that produced at least one resolvable Shopee URL, BEFORE de-duplication. */
  validLinks: number;
  /** validLinks - rows.length. */
  duplicatesRemoved: number;
  /** detected - validLinks. */
  invalidRows: number;
  /** Human-readable, non-fatal problem descriptions (e.g. "Row 4: no Shopee link found") — the file may still produce zero or more valid rows despite these. */
  warnings: string[];
  /** Set only for a genuinely unparseable file (malformed JSON, unreadable CSV) — `rows` is always [] when this is set. */
  fatalError?: string;
}

/** Sane upper bound on how many candidate rows this parser will even attempt to classify — independent of, and larger than, the existing queue's own MAX_QUEUE_ITEMS (50) truncation, which is applied later by the existing `parseQueueInput`/`processLinks` when the admin actually clicks Process. Purely a parse-time safety bound against a pathological file. */
export const MAX_PARSE_ROWS = 2000;

// -----------------------------------------------------------------------------
// Shopee URL recognition (syntactic only — never a network call). Mirrors the
// hostnames src/shopee/resolve-link.ts already recognizes for a FINAL,
// resolved Shopee page, PLUS the short-link domains an Offer Link uses
// (resolve-link.ts deliberately excludes those from its own set, since it
// only classifies an ALREADY-resolved destination — see that module's own
// doc). This parser only needs a cheap, synchronous "does this look like a
// Shopee URL" pre-filter for preview/dedup purposes; the existing queue's
// own resolveShopeeManualFacts/resolveShopeeAffiliateLink remains the sole
// real verification authority once an item is actually queued.
// -----------------------------------------------------------------------------

const SHOPEE_STOREFRONT_HOSTNAME = /(^|\.)shopee\.(com\.my|sg|co\.id|ph|vn|co\.th|tw)$/i;
const SHOPEE_SHORTLINK_HOSTNAME = /^s\.shopee\.(com\.my|sg|co\.id|ph|vn|co\.th|tw)$|^shp\.ee$/i;

function isShopeeShortlink(hostname: string): boolean {
  return SHOPEE_SHORTLINK_HOSTNAME.test(hostname);
}

function isShopeeUrl(hostname: string): boolean {
  return isShopeeShortlink(hostname) || SHOPEE_STOREFRONT_HOSTNAME.test(hostname);
}

function tryParseUrl(value: string): URL | null {
  try {
    const url = new URL(value.trim());

    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

/** True only for a syntactically-valid, Shopee-hosted URL — never a claim about whether the product it points to actually exists (that's the existing queue's job). */
function isValidShopeeUrlString(value: string | undefined): value is string {
  if (!value) {
    return false;
  }

  const url = tryParseUrl(value);

  return url !== null && isShopeeUrl(url.hostname);
}

/** Shopee's canonical `/product/{shopId}/{itemId}` product-page path — exactly the shape a real Shopee export's "Product Link" column uses. Deliberately a narrow, well-known, stable pattern (mirrors src/shopee/resolve-link.ts's own PRODUCT_PATH_PATTERN) — used here ONLY for dedup-preview purposes, never for identity verification (the existing queue re-resolves identity for real once an item is actually processed). */
const PRODUCT_LINK_PATTERN = /\/product\/(\d+)\/(\d+)\/?(?:[?#]|$)/;
const CANONICAL_ITEM_SHOP_PATTERN = /-i\.(\d+)\.(\d+)(?:[/?#]|$)/;

/** Best-effort, non-authoritative {shopId, itemId} extraction from an ALREADY-known Shopee product URL shape — never attempted against a shortlink (Offer Link), which carries no identity in its own URL. */
export function extractShopeeIdentityHint(url: string | undefined): { shopId: string; itemId: string } | null {
  if (!url) {
    return null;
  }

  const parsed = tryParseUrl(url);

  if (!parsed || isShopeeShortlink(parsed.hostname)) {
    return null;
  }

  const productMatch = PRODUCT_LINK_PATTERN.exec(parsed.pathname);

  if (productMatch) {
    return { shopId: productMatch[1], itemId: productMatch[2] };
  }

  const canonicalMatch = CANONICAL_ITEM_SHOP_PATTERN.exec(parsed.pathname);

  if (canonicalMatch) {
    return { shopId: canonicalMatch[1], itemId: canonicalMatch[2] };
  }

  return null;
}

/** Every `https?://…` substring in free text (a TXT line, or a fallback scan across an unrecognized row's cell values) that is a valid Shopee URL — shortlinks (the preferred Offer Link shape) sorted first (task section 3: "Prefer s.shopee.com.my... over shopee.com.my/product..."). */
function findShopeeUrlsInText(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s"'<>]+/g) ?? [];
  const valid = matches.filter((candidate) => isValidShopeeUrlString(candidate));

  return valid.sort((a, b) => {
    const aShort = isShopeeShortlink(new URL(a).hostname) ? 0 : 1;
    const bShort = isShopeeShortlink(new URL(b).hostname) ? 0 : 1;

    return aShort - bShort;
  });
}

// -----------------------------------------------------------------------------
// Column/field name resolution — shared between CSV headers and JSON object
// keys, case-insensitively, tolerant of spaces/underscores.
// -----------------------------------------------------------------------------

function normalizeFieldName(name: string): string {
  return name.trim().toLowerCase().replace(/[\s_-]+/g, "");
}

const FIELD_ALIASES = {
  offerLink: ["offerlink", "affiliatelink"],
  productLink: ["productlink"],
  itemId: ["itemid"],
  itemName: ["itemname", "productname", "title"],
  price: ["price"],
  shopName: ["shopname", "sellername"],
  commissionRate: ["commissionrate"],
  commission: ["commission"],
} as const;

type FieldKey = keyof typeof FIELD_ALIASES;

/** A single row's fields, looked up case/format-insensitively regardless of whether the underlying source is a CSV row (array + header map) or a JSON object. */
type FieldLookup = (key: FieldKey) => string | undefined;

function buildFieldLookup(record: Record<string, string>): FieldLookup {
  const normalized = new Map<string, string>();

  for (const [rawKey, value] of Object.entries(record)) {
    normalized.set(normalizeFieldName(rawKey), value);
  }

  return (key: FieldKey) => {
    for (const alias of FIELD_ALIASES[key]) {
      const value = normalized.get(alias);

      if (value !== undefined && value.trim().length > 0) {
        return value.trim();
      }
    }

    return undefined;
  };
}

function parsePrice(raw: string | undefined): number | undefined {
  if (!raw) {
    return undefined;
  }

  const cleaned = raw.replace(/[^0-9.]/g, "");
  const parsed = Number(cleaned);

  return Number.isFinite(parsed) && cleaned.length > 0 ? parsed : undefined;
}

/**
 * Resolves one row's fields into a normalized ShopeeImportedRow, or null
 * when no usable Shopee URL can be found anywhere on the row — column-based
 * extraction first (task section 2's preferred URL order: Offer Link ->
 * other Shopee affiliate URL -> Product Link), falling back to a generic
 * scan of every cell value (task section 3) when the expected columns are
 * absent or don't resolve to a Shopee URL.
 */
function resolveRow(lookup: FieldLookup, allValues: string[]): ShopeeImportedRow | null {
  const offerLink = lookup("offerLink");
  const productLink = lookup("productLink");

  let affiliateUrl: string | undefined;

  if (isValidShopeeUrlString(offerLink)) {
    affiliateUrl = offerLink;
  } else if (isValidShopeeUrlString(productLink)) {
    affiliateUrl = productLink;
  } else {
    // Generic fallback (task section 3): neither expected column resolved —
    // scan every cell value on this row for a Shopee-looking URL.
    for (const value of allValues) {
      const found = findShopeeUrlsInText(value);

      if (found.length > 0) {
        affiliateUrl = found[0];
        break;
      }
    }
  }

  if (!affiliateUrl) {
    return null;
  }

  const identityFromProductLink = extractShopeeIdentityHint(isValidShopeeUrlString(productLink) ? productLink : undefined);
  const explicitItemId = lookup("itemId");

  // Task section 3 ("file row is authoritative for expected identity"):
  // when Product Link resolves to a genuine shopId+itemId PAIR, that pair is
  // used as a unit — it is the one place this row's shopId can come from at
  // all (a real Shopee export has no separate "Shop Id" column), and using
  // it as a pair keeps itemId internally consistent with shopId rather than
  // silently mixing an explicit "Item Id" column value with a shopId derived
  // from a possibly-different link. Only when Product Link doesn't resolve
  // to anything does the explicit "Item Id" column stand alone (itemId-only,
  // no shopId) — unchanged from the previous behaviour.
  const identity = identityFromProductLink ?? (explicitItemId ? { itemId: explicitItemId, shopId: undefined } : null);

  return {
    affiliateUrl,
    ...(isValidShopeeUrlString(productLink) ? { productUrl: productLink } : {}),
    ...(identity?.shopId ? { shopId: identity.shopId } : {}),
    ...(identity?.itemId ? { itemId: identity.itemId } : {}),
    ...(lookup("itemName") ? { itemName: lookup("itemName") } : {}),
    ...(parsePrice(lookup("price")) !== undefined ? { price: parsePrice(lookup("price")) } : {}),
    ...(lookup("shopName") ? { shopName: lookup("shopName") } : {}),
    ...(lookup("commissionRate") ? { commissionRate: lookup("commissionRate") } : {}),
    ...(lookup("commission") ? { commission: lookup("commission") } : {}),
  };
}

// -----------------------------------------------------------------------------
// CSV — a small RFC4180-ish reader (quoted fields, doubled-quote escaping,
// embedded commas/newlines inside quotes). No dependency.
// -----------------------------------------------------------------------------

function parseCsvRows(content: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;

  function endField(): void {
    row.push(field);
    field = "";
  }

  function endRow(): void {
    endField();
    rows.push(row);
    row = [];
  }

  while (i < content.length) {
    const char = content[i];

    if (inQuotes) {
      if (char === '"') {
        if (content[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }

        inQuotes = false;
        i += 1;
        continue;
      }

      field += char;
      i += 1;
      continue;
    }

    // A quote only OPENS quoted-field mode when it is the very first
    // character of a field (immediately after a comma, or at the start of
    // a row) — a stray `"` appearing mid-field (e.g. a genuine inch mark in
    // `75" QLED TV`) is common in real-world exports and is treated as a
    // literal character, never as malformed-CSV quote syntax. This is more
    // permissive than strict RFC4180, deliberately — real Shopee exports
    // are not guaranteed to escape every inch mark.
    if (char === '"' && field.length === 0) {
      inQuotes = true;
      i += 1;
      continue;
    }

    if (char === ",") {
      endField();
      i += 1;
      continue;
    }

    if (char === "\r") {
      i += 1;
      continue;
    }

    if (char === "\n") {
      endRow();
      i += 1;
      continue;
    }

    field += char;
    i += 1;
  }

  // Final field/row, if the file didn't end with a trailing newline.
  if (field.length > 0 || row.length > 0) {
    endRow();
  }

  return rows.filter((r) => !(r.length === 1 && r[0].trim().length === 0));
}

function parseCsv(content: string): ShopeeImportParseResult {
  const table = parseCsvRows(content);

  if (table.length === 0) {
    return emptyResult("csv", "The file has no rows.");
  }

  const header = table[0];
  const dataRows = table.slice(1, 1 + MAX_PARSE_ROWS);

  const rows: ShopeeImportedRow[] = [];
  const warnings: string[] = [];
  let invalidCount = 0;

  dataRows.forEach((cells, index) => {
    const record: Record<string, string> = {};

    header.forEach((headerName, columnIndex) => {
      record[headerName] = cells[columnIndex] ?? "";
    });

    const lookup = buildFieldLookup(record);
    const resolved = resolveRow(lookup, cells);

    if (!resolved) {
      invalidCount += 1;
      warnings.push(`Row ${index + 2}: no Shopee link found.`);

      return;
    }

    rows.push(resolved);
  });

  return dedupeAndFinish("csv", dataRows.length, rows, invalidCount, warnings);
}

// -----------------------------------------------------------------------------
// JSON — array of objects, or an object containing an array.
// -----------------------------------------------------------------------------

const ARRAY_CONTAINER_KEYS = ["items", "data", "rows", "products", "results", "list"];

function findArrayInObject(value: Record<string, unknown>): unknown[] | null {
  for (const key of ARRAY_CONTAINER_KEYS) {
    const candidate = value[key];

    if (Array.isArray(candidate)) {
      return candidate;
    }
  }

  for (const candidate of Object.values(value)) {
    if (Array.isArray(candidate)) {
      return candidate;
    }
  }

  return null;
}

function stringifyJsonValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }

  return typeof value === "string" ? value : typeof value === "number" ? String(value) : typeof value === "object" ? "" : String(value);
}

function parseJson(content: string): ShopeeImportParseResult {
  let parsed: unknown;

  try {
    parsed = JSON.parse(content);
  } catch {
    return { ...emptyResult("json"), fatalError: "Could not parse this file as JSON." };
  }

  let items: unknown[] | null = null;

  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed !== null && typeof parsed === "object") {
    items = findArrayInObject(parsed as Record<string, unknown>);
  }

  if (items === null) {
    return { ...emptyResult("json"), fatalError: "Could not find a list of products in this JSON file." };
  }

  const dataRows = items.slice(0, MAX_PARSE_ROWS);
  const rows: ShopeeImportedRow[] = [];
  const warnings: string[] = [];
  let invalidCount = 0;

  dataRows.forEach((item, index) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      invalidCount += 1;
      warnings.push(`Item ${index + 1}: not a product object.`);

      return;
    }

    const record: Record<string, string> = {};
    const allValues: string[] = [];

    for (const [key, value] of Object.entries(item as Record<string, unknown>)) {
      const stringValue = stringifyJsonValue(value);

      record[key] = stringValue;

      if (stringValue) {
        allValues.push(stringValue);
      }
    }

    const lookup = buildFieldLookup(record);
    const resolved = resolveRow(lookup, allValues);

    if (!resolved) {
      invalidCount += 1;
      warnings.push(`Item ${index + 1}: no Shopee link found.`);

      return;
    }

    rows.push(resolved);
  });

  return dedupeAndFinish("json", dataRows.length, rows, invalidCount, warnings);
}

// -----------------------------------------------------------------------------
// TXT — one Shopee URL per line (or embedded within a line of free text).
// -----------------------------------------------------------------------------

function parseTxt(content: string): ShopeeImportParseResult {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, MAX_PARSE_ROWS);

  if (lines.length === 0) {
    return emptyResult("txt", "The file has no content.");
  }

  const rows: ShopeeImportedRow[] = [];
  const warnings: string[] = [];
  let invalidCount = 0;

  lines.forEach((line, index) => {
    const found = findShopeeUrlsInText(line);

    if (found.length === 0) {
      invalidCount += 1;
      warnings.push(`Line ${index + 1}: no Shopee link found.`);

      return;
    }

    rows.push({ affiliateUrl: found[0] });
  });

  return dedupeAndFinish("txt", lines.length, rows, invalidCount, warnings);
}

// -----------------------------------------------------------------------------
// Shared dedup + result assembly.
// -----------------------------------------------------------------------------

/** Normalizes a URL for exact-string dedup only (never rewrites what actually gets queued — the ORIGINAL affiliateUrl string on the kept row is always preserved verbatim, task: "exact affiliate URL preserved"). */
function normalizeUrlForDedup(url: string): string {
  return url.trim().replace(/\/$/, "");
}

/**
 * Dedupe preference (task section 7): shopId+itemId when resolvable
 * (extracted from a Product Link the row also carried, when present —
 * shortlink-only rows fall back to normalized affiliateUrl). First
 * occurrence wins, mirroring parseQueueInput's own "first wins" rule.
 */
function dedupeRows(rows: ShopeeImportedRow[]): { deduped: ShopeeImportedRow[]; duplicatesRemoved: number } {
  const seen = new Set<string>();
  const deduped: ShopeeImportedRow[] = [];

  for (const row of rows) {
    const identity = extractShopeeIdentityHint(row.productUrl);
    const key = identity ? `id:${identity.shopId}:${identity.itemId}` : `url:${normalizeUrlForDedup(row.affiliateUrl)}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    deduped.push(row);
  }

  return { deduped, duplicatesRemoved: rows.length - deduped.length };
}

function dedupeAndFinish(
  format: ShopeeImportFormat,
  detected: number,
  validRows: ShopeeImportedRow[],
  invalidCount: number,
  warnings: string[]
): ShopeeImportParseResult {
  const { deduped, duplicatesRemoved } = dedupeRows(validRows);

  return {
    format,
    rows: deduped,
    detected,
    validLinks: validRows.length,
    duplicatesRemoved,
    invalidRows: invalidCount,
    warnings,
  };
}

function emptyResult(format: ShopeeImportFormat, warning?: string): ShopeeImportParseResult {
  return {
    format,
    rows: [],
    detected: 0,
    validLinks: 0,
    duplicatesRemoved: 0,
    invalidRows: 0,
    warnings: warning ? [warning] : [],
  };
}

function detectFormat(fileName: string): ShopeeImportFormat {
  const extension = fileName.toLowerCase().split(".").pop();

  if (extension === "csv") return "csv";
  if (extension === "json") return "json";
  if (extension === "txt") return "txt";

  return "unknown";
}

/**
 * The one public entry point. `content` is the already-read file text (the
 * caller reads the File via `File.text()`) — this function itself performs
 * no I/O, making it trivially safe to unit test and to run in any
 * environment.
 */
export function parseShopeeImportFile(content: string, fileName: string): ShopeeImportParseResult {
  const format = detectFormat(fileName);

  if (format === "csv") return parseCsv(content);
  if (format === "json") return parseJson(content);
  if (format === "txt") return parseTxt(content);

  return { ...emptyResult("unknown"), fatalError: "Unsupported file type. Please upload a .csv, .json, or .txt file." };
}

/**
 * A plain, affiliateUrl-only text projection of parsed import rows — kept
 * as a small pure utility, still covered by this module's own tests.
 *
 * NOT used by ShopeeFileImportPanel.tsx any more (file-import identity
 * hardening, production bug: alternating CAPTURE_IDENTITY_MISMATCH specific
 * to file-imported batches). This is exactly the collapsing step that bug
 * traced back to: joining rows into bare URL text and re-parsing them
 * through `processLinks(rawText)` discarded every row's own Product-Link-
 * derived shopId/itemId before it ever reached the queue, leaving capture
 * verification with nothing more reliable than the server's own per-request
 * affiliate-link redirect resolution. The panel now calls
 * `queue.processImportedRows(rows)` directly with the full row objects (see
 * shopee-queue-controller.ts's `ShopeeQueueSourceRow`/`buildImportedQueueItems`),
 * so each row's identity hints survive into its own queue item instead.
 */
export function buildQueueTextFromImportedRows(rows: ShopeeImportedRow[]): string {
  return rows.map((row) => row.affiliateUrl).join("\n");
}
