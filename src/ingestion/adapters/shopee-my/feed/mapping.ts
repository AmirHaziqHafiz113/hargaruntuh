/**
 * ShopeeFeedMapper — column-mapping layer B/C from the task's diagram:
 *
 *   Raw feed row -> (this module) -> ShopeeCatalogItem -> existing Shopee
 *   normalizer (../normalize.ts) -> NormalizedListing
 *
 * Deliberately does NOT hard-code a guess at Shopee's real column names
 * (e.g. "item_id", "productid") as authoritative — see the task's own "no
 * fake auto-detection" requirement. The mapping (logical ShopeeCatalogItem
 * field -> feed column name) is always supplied explicitly by the caller
 * (in practice, an admin choosing columns in the feed-preview UI); this
 * module only validates that mapping and applies it. Pure and
 * dependency-free — no filesystem, no network, no database.
 *
 * Business-rule validation (price >= 0, well-formed URLs, required-field
 * blankness) is deliberately NOT duplicated here. A mapped row is handed to
 * the EXISTING mapShopeeItemToListing() + validateListing() pipeline
 * (../normalize.ts, src/ingestion/validation.ts — see ./dry-run.ts), the
 * same "adapter translates, engine validates" split every other adapter in
 * this codebase already follows. This module's only job is reshaping a raw
 * row into a ShopeeCatalogItem-shaped object using the caller-supplied
 * column names.
 */

import type { ShopeeCatalogItem } from "../types";

/**
 * Logical targets a feed column can be mapped to — mirrors ShopeeCatalogItem
 * (../types.ts) field-for-field, plus `soldCount` (present on
 * ShopeeCatalogItem, even though it has no home in NormalizedListing yet —
 * see normalize.ts's own doc on that gap).
 */
export const SHOPEE_FEED_LOGICAL_FIELDS = [
  "itemId",
  "shopId",
  "modelId",
  "title",
  "shopName",
  "productUrl",
  "imageUrl",
  "affiliateUrl",
  "category",
  "currentPrice",
  "originalPrice",
  "rating",
  "reviewCount",
  "soldCount",
  "stockStatus",
  "sourceTimestamp",
] as const;

export type ShopeeFeedLogicalField = (typeof SHOPEE_FEED_LOGICAL_FIELDS)[number];

/**
 * The logical fields a mapping must supply before any row can be processed
 * at all — mirrors the same required set adapter.ts's assertShopeeCatalogItem
 * enforces for a live ShopeeCatalogProvider today (itemId, shopId, title,
 * shopName, currentPrice), so a feed-sourced item is held to the identical
 * bar. Everything else may be left unmapped.
 */
export const REQUIRED_SHOPEE_FEED_FIELDS: readonly ShopeeFeedLogicalField[] = [
  "itemId",
  "shopId",
  "title",
  "shopName",
  "currentPrice",
];

const NUMERIC_FIELDS: ReadonlySet<ShopeeFeedLogicalField> = new Set(["rating", "reviewCount", "soldCount"]);

/** Logical field -> feed column name. Only the fields the caller has actually chosen to map are present. */
export type ShopeeFeedColumnMapping = Partial<Record<ShopeeFeedLogicalField, string>>;

export interface MappingValidationIssue {
  /** Null for a mapping-wide problem (currently unused, reserved for symmetry with per-field issues). */
  field: ShopeeFeedLogicalField | null;
  message: string;
}

export type MappingValidationResult = { ok: true } | { ok: false; issues: MappingValidationIssue[] };

/**
 * Validates a mapping CONFIGURATION — not any particular row's data. Checks:
 *
 *  - every required logical field is mapped to some column
 *  - every mapped column name actually exists in the file's detected headers
 *  - no two logical fields are mapped to the same column, which is almost
 *    always a mistake (e.g. picking "price" for both currentPrice and
 *    originalPrice) and would otherwise silently produce identical values
 *
 * Per-row problems (a mapped column whose cell is blank/malformed for a
 * specific row) are NOT this function's job — see the module doc.
 */
export function validateShopeeFeedMapping(
  mapping: ShopeeFeedColumnMapping,
  availableColumns: string[]
): MappingValidationResult {
  const issues: MappingValidationIssue[] = [];
  const columnSet = new Set(availableColumns);
  const usedColumns = new Map<string, ShopeeFeedLogicalField>();

  for (const field of REQUIRED_SHOPEE_FEED_FIELDS) {
    const column = mapping[field];

    if (column === undefined || column.trim().length === 0) {
      issues.push({ field, message: `"${field}" must be mapped to a column` });
    }
  }

  for (const field of SHOPEE_FEED_LOGICAL_FIELDS) {
    const column = mapping[field];

    if (column === undefined || column.trim().length === 0) {
      continue;
    }

    if (!columnSet.has(column)) {
      issues.push({ field, message: `"${field}" is mapped to column "${column}", which was not found in the file` });
      continue;
    }

    const existing = usedColumns.get(column);

    if (existing !== undefined) {
      issues.push({
        field,
        message: `Column "${column}" is mapped to both "${existing}" and "${field}" — each column may map to only one field`,
      });
      continue;
    }

    usedColumns.set(column, field);
  }

  return issues.length === 0 ? { ok: true } : { ok: false, issues };
}

/** `undefined`/`null` -> undefined. Anything else -> its string form, trimmed; an empty result is also undefined (a blank cell means "not provided", not "provided as empty string"). */
function toOptionalString(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }

  const text = typeof raw === "string" ? raw : String(raw);
  const trimmed = text.trim();

  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * `undefined`/`null`/blank -> undefined (field genuinely absent). Anything
 * else is coerced with `Number(...)`, INCLUDING an unparseable value, which
 * becomes `NaN` rather than being dropped or throwing — the same convention
 * price.ts already uses for currentPrice/originalPrice, so an unparseable
 * rating/reviewCount surfaces as a normal validateListing() issue downstream
 * instead of silently vanishing.
 */
function toOptionalNumber(raw: unknown): number | undefined {
  const text = toOptionalString(raw);

  return text === undefined ? undefined : Number(text);
}

/**
 * Reshapes one raw feed row into a ShopeeCatalogItem-shaped object, using
 * ONLY the columns the mapping explicitly names. A field the mapping does
 * not map is simply absent on the result — never guessed.
 *
 * `currentPrice`/`originalPrice` are passed through completely unconverted
 * (whatever the cell held — usually a string), matching ShopeeCatalogItem's
 * own `unknown` typing for those two fields: parsing "RM 1,299.00"-style
 * values is price.ts's job, invoked later by the existing normalizer, not
 * this mapper's.
 *
 * Does not validate required-field presence/blankness for a specific row —
 * see the module doc for why that is deliberately left to
 * mapShopeeItemToListing()/validateListing() downstream (./dry-run.ts).
 */
export function mapFeedRowToShopeeCatalogItem(
  row: Record<string, unknown>,
  mapping: ShopeeFeedColumnMapping
): ShopeeCatalogItem {
  const get = (field: ShopeeFeedLogicalField): unknown => {
    const column = mapping[field];

    return column === undefined ? undefined : row[column];
  };

  return {
    // Cast: required by ShopeeCatalogItem's type, but a row with a blank/
    // missing mapped cell can still legitimately produce "" or undefined
    // here — mapShopeeItemToListing()'s own stableId() already throws a
    // clear, engine-recognized "normalize_failed" error for that case (see
    // ./dry-run.ts), so this function does not duplicate that check.
    itemId: toOptionalString(get("itemId")) ?? "",
    shopId: toOptionalString(get("shopId")) ?? "",
    modelId: toOptionalString(get("modelId")),
    title: toOptionalString(get("title")) ?? "",
    shopName: toOptionalString(get("shopName")) ?? "",
    productUrl: toOptionalString(get("productUrl")),
    imageUrl: toOptionalString(get("imageUrl")),
    affiliateUrl: toOptionalString(get("affiliateUrl")),
    category: toOptionalString(get("category")),
    currentPrice: get("currentPrice"),
    originalPrice: get("originalPrice"),
    rating: toOptionalNumber(get("rating")),
    reviewCount: toOptionalNumber(get("reviewCount")),
    soldCount: toOptionalNumber(get("soldCount")),
    stockStatus: toOptionalString(get("stockStatus")),
    sourceTimestamp: toOptionalString(get("sourceTimestamp")),
  };
}

/** Exposed for tests/UI that need to distinguish a numeric logical field from a text one (e.g. to render an appropriate input hint). */
export function isNumericShopeeFeedField(field: ShopeeFeedLogicalField): boolean {
  return NUMERIC_FIELDS.has(field);
}
