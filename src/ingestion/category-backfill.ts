/**
 * One-time reconciliation for existing PRODUCTS that already have stored
 * category evidence (their own `name`) but never got a `category_id`
 * relationship — the exact gap the production category-assignment
 * investigation found (see this task's own final report for the full
 * root-cause trace).
 *
 * Deliberately reuses the EXISTING, already-shipped keyword mapper
 * (`mapShopeeCategoryToSlug`, src/ingestion/adapters/shopee-my/category-map.ts)
 * rather than a second, Shopee-specific or AI-driven classifier — the same
 * "normalize -> map to canonical Cheapskit category" rule this task's own
 * instructions ask for. No DeepSeek call anywhere in this file.
 *
 * Idempotent and safe to run twice: both the dry-run scan AND the real
 * update are scoped to `category_id IS NULL` — a product that already has
 * ANY category (from this backfill or from its own ingestion path) is
 * never touched again, and a product this mapper cannot confidently match
 * (`mapShopeeCategoryToSlug` returns `undefined`) is left alone rather than
 * guessed.
 *
 * Server-only. No schema change — `products.category_id` already exists
 * (supabase/migrations/0001_core_schema.sql).
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import { mapShopeeCategoryToSlug } from "./adapters/shopee-my/category-map";
import { loadCategoryIds } from "./repository";

/** Bounded per invocation — matches this being a one-time reconciliation utility, not a background job; run it again (safe, idempotent) to cover more if the true count exceeds this. */
export const CATEGORY_BACKFILL_SCAN_LIMIT = 2000;

export interface CategoryBackfillCandidate {
  productId: string;
  productName: string;
  matchedCategorySlug: string;
}

export interface CategoryBackfillResult {
  dryRun: boolean;
  /** How many uncategorized products were examined this run (bounded by CATEGORY_BACKFILL_SCAN_LIMIT). */
  scanned: number;
  /** Products whose name confidently mapped to a canonical category. */
  candidates: CategoryBackfillCandidate[];
  /** Only non-zero when dryRun is false — how many rows were actually updated. */
  applied: number;
}

interface RawProductRow {
  id: string;
  name: string;
}

/**
 * Scans (dry-run) or applies (dryRun: false) the category backfill.
 *
 * Safety guarantees, all enforced by the query shape itself rather than
 * application-level bookkeeping:
 *   - only ever reads/writes rows where `category_id IS NULL` — a product
 *     with any existing category (however it got one) is never touched.
 *   - only ever writes a category this run's own scan already confidently
 *     matched (never a broader "categorize everything" pass).
 *   - `dryRun: false` still re-applies the `category_id IS NULL` filter on
 *     the UPDATE itself (`.eq("id", ...).is("category_id", null)`), not
 *     just the earlier SELECT — closes the (unlikely, but real) window
 *     where something else categorized the product between the scan and
 *     the write; that update then simply matches zero rows rather than
 *     overwriting anything.
 */
export async function backfillProductCategories(options: { dryRun: boolean }): Promise<CategoryBackfillResult> {
  const categoryIds = await loadCategoryIds();

  const { data, error } = await supabaseAdmin
    .from("products")
    .select("id, name")
    .is("category_id", null)
    .limit(CATEGORY_BACKFILL_SCAN_LIMIT);

  if (error) {
    throw new Error(`category backfill scan failed: ${error.message}`);
  }

  const rows = (data ?? []) as RawProductRow[];
  const candidates: CategoryBackfillCandidate[] = [];

  for (const row of rows) {
    const matchedSlug = mapShopeeCategoryToSlug(row.name);

    // Only a slug BOTH the deterministic mapper found AND that actually
    // exists in the live `categories` table counts as sufficient evidence
    // — never inventing a category row, never guessing past what the
    // mapper itself is confident about.
    if (matchedSlug && categoryIds.has(matchedSlug)) {
      candidates.push({ productId: row.id, productName: row.name, matchedCategorySlug: matchedSlug });
    }
  }

  if (options.dryRun) {
    return { dryRun: true, scanned: rows.length, candidates, applied: 0 };
  }

  let applied = 0;

  for (const candidate of candidates) {
    const categoryId = categoryIds.get(candidate.matchedCategorySlug);

    if (!categoryId) {
      continue;
    }

    const { error: updateError } = await supabaseAdmin
      .from("products")
      .update({ category_id: categoryId })
      .eq("id", candidate.productId)
      .is("category_id", null);

    if (updateError) {
      throw new Error(`category backfill update failed for product ${candidate.productId}: ${updateError.message}`);
    }

    applied += 1;
  }

  return { dryRun: false, scanned: rows.length, candidates, applied };
}
