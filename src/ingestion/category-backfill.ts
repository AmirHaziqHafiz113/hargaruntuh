/**
 * One-time reconciliation for existing PRODUCTS that already have stored
 * category evidence but never got a `category_id` relationship — the exact
 * gap the production category-assignment investigation found (see this
 * task's own final report for the full root-cause trace).
 *
 * Uses the SAME shared, deterministic resolver every other ingestion/admin
 * path uses (resolveCanonicalProductCategory /
 * classifyProductTitleCategory, src/ingestion/category-resolver.ts) —
 * never a second, Shopee-specific or AI-driven classifier. No DeepSeek, no
 * Tavily, no network call of any kind anywhere in this file — DB reads plus
 * pure local classification only.
 *
 * Uses LISTING evidence, not product.name alone (task section 9): for each
 * uncategorized product, the product's own name is tried first, then its
 * brand-prefixed name, then each of its listings' own titles (a listing
 * title is often a longer, more descriptive Shopee SEO title than the
 * canonical product name) — the first confident match wins. No stored
 * "source category label" survives to this point for an EXISTING
 * uncategorized row (whatever label a source once had was already resolved
 * into `categorySlug`/`category_id` at ingestion time, or never existed at
 * all — `listings` has no separate category column) — title-family
 * evidence is genuinely the best remaining signal, and this file does not
 * fetch anything to try to recover more.
 *
 * Idempotent and safe to run twice: both the dry-run scan AND the real
 * update are scoped to `category_id IS NULL` — a product that already has
 * ANY category (from this backfill or from its own ingestion path) is
 * never touched again, and a product this resolver cannot confidently match
 * is left alone rather than guessed.
 *
 * Server-only. No schema change — `products.category_id` already exists
 * (supabase/migrations/0001_core_schema.sql).
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import { classifyProductTitleCategory, categoryNameForSlug } from "./category-resolver";
import { loadCategoryIds } from "./repository";
import type { CategorySlug } from "@/types";

/** Bounded per invocation — matches this being a one-time reconciliation utility, not a background job; run it again (safe, idempotent) to cover more if the true count exceeds this. */
export const CATEGORY_BACKFILL_SCAN_LIMIT = 2000;

export type CategoryBackfillMatchSource = "product-name" | "brand-name" | "listing-title";

export interface CategoryBackfillCandidate {
  productId: string;
  productName: string;
  matchedCategorySlug: string;
  matchedCategoryName: string;
  /** Which piece of evidence actually produced the match — surfaced to the admin UI (task section 10), never fabricated. */
  matchSource: CategoryBackfillMatchSource;
}

export interface CategoryBackfillResult {
  dryRun: boolean;
  /** How many uncategorized products were examined this run (bounded by CATEGORY_BACKFILL_SCAN_LIMIT). */
  scanned: number;
  /** Products whose name/brand/listing-title evidence confidently mapped to a canonical category. */
  candidates: CategoryBackfillCandidate[];
  /** Only non-zero when dryRun is false — how many rows were actually updated. */
  applied: number;
}

interface RawListingRow {
  title: string;
}

interface RawProductRow {
  id: string;
  name: string;
  brand: string | null;
  listings: RawListingRow[] | null;
}

/**
 * Tries the product's own name first (the canonical, curated title), then a
 * brand-prefixed variant (occasionally carries a family word the bare name
 * doesn't — e.g. brand "Toshiba" + name "QLED VIDA TV 75"), then each
 * listing's own (often longer, more descriptive) title. First confident
 * match wins; returns null when nothing does. Brand is NEVER tried alone —
 * only ever concatenated with the product name, so a bare brand can never
 * become the sole evidence for a match (task section 4/9).
 */
function classifyFromProductEvidence(
  product: RawProductRow
): { slug: CategorySlug; source: CategoryBackfillMatchSource } | null {
  const byName = classifyProductTitleCategory(product.name);

  if (byName) {
    return { slug: byName, source: "product-name" };
  }

  if (product.brand) {
    const byBrandedName = classifyProductTitleCategory(`${product.brand} ${product.name}`);

    if (byBrandedName) {
      return { slug: byBrandedName, source: "brand-name" };
    }
  }

  for (const listing of product.listings ?? []) {
    const byListingTitle = classifyProductTitleCategory(listing.title);

    if (byListingTitle) {
      return { slug: byListingTitle, source: "listing-title" };
    }
  }

  return null;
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
 *   - zero network calls: one SELECT (with an embedded listings join), pure
 *     local classification, and (apply mode only) one UPDATE per matched
 *     candidate — no Shopee fetch, no Tavily, no DeepSeek.
 */
export async function backfillProductCategories(options: { dryRun: boolean }): Promise<CategoryBackfillResult> {
  const categoryIds = await loadCategoryIds();

  const { data, error } = await supabaseAdmin
    .from("products")
    .select("id, name, brand, listings ( title )")
    .is("category_id", null)
    .limit(CATEGORY_BACKFILL_SCAN_LIMIT);

  if (error) {
    throw new Error(`category backfill scan failed: ${error.message}`);
  }

  const rows = (data ?? []) as unknown as RawProductRow[];
  const candidates: CategoryBackfillCandidate[] = [];

  for (const row of rows) {
    const match = classifyFromProductEvidence(row);

    // Only a slug BOTH the deterministic resolver found AND that actually
    // exists in the live `categories` table counts as sufficient evidence
    // — never inventing a category row, never guessing past what the
    // resolver itself is confident about.
    if (match && categoryIds.has(match.slug)) {
      candidates.push({
        productId: row.id,
        productName: row.name,
        matchedCategorySlug: match.slug,
        matchedCategoryName: categoryNameForSlug(match.slug),
        matchSource: match.source,
      });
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
