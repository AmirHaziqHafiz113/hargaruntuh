/**
 * Dry-run ingestion analysis for a mapped Shopee feed — layer C -> D from the
 * task's diagram, minus persistence. For each row it runs EXACTLY the same
 * two steps the real ingestion engine runs per item
 * (src/ingestion/ingest.ts's processItem: adapter.normalize() then
 * validateListing()), so "would this row be accepted" here means the same
 * thing it would mean during a real import — without ever touching the
 * database, creating an import run, or making any network/file-system call.
 * Pure and dependency-free.
 *
 * Explicitly does NOT query the database for "would insert vs. would
 * update" — see the task's own "prefer file-internal analysis first"
 * scope note. Duplicate/variant detection below is entirely WITHIN the
 * uploaded file.
 */

import { DEFAULT_VARIANT_ID } from "../../../types";
import type { ValidatedListing, ValidationIssue } from "../../../types";
import { validateListing } from "../../../validation";
import { mapShopeeItemToListing } from "../normalize";
import { mapFeedRowToShopeeCatalogItem, type ShopeeFeedColumnMapping } from "./mapping";

export interface DryRunRowOutcome {
  index: number;
  outcome: "accepted" | "rejected";
  reason?: "normalize_failed" | "validation_failed";
  /** Present only for a normalize_failed row — the thrown error's message. */
  message?: string;
  /** Present only for a validation_failed row — the same structured issues validateListing() itself produces. */
  issues?: ValidationIssue[];
  /** `${marketplaceSlug}:${externalProductId}:${externalVariantId}` — present only when normalization succeeded (accepted or validation_failed; absent for normalize_failed, which has no reliable identity). */
  identity?: string;
  /** Present only when accepted. */
  listing?: ValidatedListing;
}

export interface DuplicateIdentityGroup {
  identity: string;
  /** 0-based row indices sharing this identity, in file order. */
  rowIndices: number[];
}

export interface VariantGroup {
  marketplaceSlug: string;
  externalProductId: string;
  variantIds: string[];
}

export interface DryRunSummary {
  totalRows: number;
  accepted: number;
  rejected: number;
  normalizeFailed: number;
  validationFailed: number;
  /** Groups of 2+ rows sharing the same external identity within this file. */
  duplicateIdentities: DuplicateIdentityGroup[];
  /** Same (marketplaceSlug, externalProductId) appearing with 2+ distinct variant ids. */
  variantGroups: VariantGroup[];
  /** Rows rejected because a required field (identity, title, shop name, price) was missing/blank. */
  missingRequiredFieldRows: number;
  /** Rows rejected over a malformed URL (productUrl/imageUrl/affiliateUrl/merchantStoreUrl). */
  malformedUrlRows: number;
  /** Rows rejected over a malformed price (currentPrice/originalPrice). */
  malformedPriceRows: number;
}

export interface DryRunResult {
  summary: DryRunSummary;
  rows: DryRunRowOutcome[];
}

function identityOf(listing: { marketplaceSlug: string; externalProductId: string; externalVariantId?: string }): string {
  return `${listing.marketplaceSlug}:${listing.externalProductId}:${listing.externalVariantId ?? DEFAULT_VARIANT_ID}`;
}

const REQUIRED_FIELD_CODES = new Set(["required", "blank"]);
const URL_FIELDS = new Set(["productUrl", "imageUrl", "affiliateUrl", "merchantStoreUrl"]);
const PRICE_FIELDS = new Set(["currentPrice", "originalPrice"]);

function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown error";
}

/**
 * Runs the dry-run pass over every parsed row and produces both the
 * per-row outcomes and the aggregate summary the admin preview UI renders.
 * `mapping` is assumed already validated (see validateShopeeFeedMapping) —
 * this function does not re-check it.
 */
export function analyzeShopeeFeedRows(
  rows: Array<{ index: number; fields: Record<string, unknown> }>,
  mapping: ShopeeFeedColumnMapping
): DryRunResult {
  const outcomes: DryRunRowOutcome[] = [];
  const identityRows = new Map<string, number[]>();
  const variantIdsByProduct = new Map<string, { marketplaceSlug: string; externalProductId: string; variantIds: Set<string> }>();

  let accepted = 0;
  let normalizeFailed = 0;
  let validationFailed = 0;
  let missingRequiredFieldRows = 0;
  let malformedUrlRows = 0;
  let malformedPriceRows = 0;

  for (const row of rows) {
    const item = mapFeedRowToShopeeCatalogItem(row.fields, mapping);

    let normalized: ReturnType<typeof mapShopeeItemToListing>;

    try {
      normalized = mapShopeeItemToListing(item);
    } catch (error) {
      normalizeFailed += 1;
      outcomes.push({ index: row.index, outcome: "rejected", reason: "normalize_failed", message: toMessage(error) });
      continue;
    }

    const identity = identityOf(normalized);
    const validation = validateListing(normalized);

    if (!validation.ok) {
      validationFailed += 1;

      if (validation.issues.some((issue) => REQUIRED_FIELD_CODES.has(issue.code))) {
        missingRequiredFieldRows += 1;
      }

      if (validation.issues.some((issue) => issue.code === "invalid_url" && URL_FIELDS.has(issue.field))) {
        malformedUrlRows += 1;
      }

      if (
        validation.issues.some(
          (issue) => PRICE_FIELDS.has(issue.field) && issue.code !== "required" && issue.code !== "blank"
        )
      ) {
        malformedPriceRows += 1;
      }

      outcomes.push({
        index: row.index,
        outcome: "rejected",
        reason: "validation_failed",
        issues: validation.issues,
        identity,
      });
      continue;
    }

    accepted += 1;
    outcomes.push({ index: row.index, outcome: "accepted", identity, listing: validation.value });

    const existingRows = identityRows.get(identity) ?? [];

    existingRows.push(row.index);
    identityRows.set(identity, existingRows);

    const productKey = `${validation.value.marketplaceSlug}:${validation.value.externalProductId}`;
    const productEntry = variantIdsByProduct.get(productKey) ?? {
      marketplaceSlug: validation.value.marketplaceSlug,
      externalProductId: validation.value.externalProductId,
      variantIds: new Set<string>(),
    };

    productEntry.variantIds.add(validation.value.externalVariantId);
    variantIdsByProduct.set(productKey, productEntry);
  }

  const duplicateIdentities: DuplicateIdentityGroup[] = Array.from(identityRows.entries())
    .filter(([, indices]) => indices.length > 1)
    .map(([identity, rowIndices]) => ({ identity, rowIndices }));

  const variantGroups: VariantGroup[] = Array.from(variantIdsByProduct.values())
    .filter((entry) => entry.variantIds.size > 1)
    .map((entry) => ({
      marketplaceSlug: entry.marketplaceSlug,
      externalProductId: entry.externalProductId,
      variantIds: Array.from(entry.variantIds),
    }));

  return {
    summary: {
      totalRows: rows.length,
      accepted,
      rejected: normalizeFailed + validationFailed,
      normalizeFailed,
      validationFailed,
      duplicateIdentities,
      variantGroups,
      missingRequiredFieldRows,
      malformedUrlRows,
      malformedPriceRows,
    },
    rows: outcomes,
  };
}
