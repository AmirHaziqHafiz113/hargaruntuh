"use server";

/**
 * Targeted, batch-scoped category reconciliation for a Shopee bulk-intake
 * batch (task Part B section 8) — deliberately NOT the full "Reconcile All
 * Categories" catalogue scan (src/ingestion/category-backfill.ts), which
 * this function never calls and never approximates. Every product a Shopee
 * batch touches already gets automatic category resolution the moment it's
 * persisted (the shared resolveCanonicalProductCategory() call inside
 * src/ingestion/observe-listing.ts, wired in a prior task) — this function
 * exists ONLY to catch the rare product that was already an EXISTING row
 * (so createProduct()'s own category resolution never ran for it at all —
 * see repository.ts's persistListing: category is only ever set at product
 * CREATION time) and still has no category.
 *
 * Scope is bounded to exactly the Shopee items this batch touched (by their
 * own itemId, already known to the queue) — never a broader scan of the
 * products table. Reuses the SAME deterministic evidence-based classifier
 * category-backfill.ts uses (classifyFromProductEvidence,
 * src/ingestion/category-resolver.ts) — no second mapper. Zero DeepSeek,
 * zero Tavily, zero network calls of any kind: one SELECT (scoped to this
 * batch's itemIds AND category_id IS NULL), pure local classification, and
 * one UPDATE per confidently-matched product.
 */

import { classifyFromProductEvidence, categoryNameForSlug } from "@/ingestion/category-resolver";
import { loadCategoryIds, loadMarketplaceIds } from "@/ingestion/repository";
import { requireAdmin } from "@/lib/auth/admin";
import { supabaseAdmin } from "@/lib/supabase-admin";

const SHOPEE_MARKETPLACE_SLUG = "shopee";

export interface TargetedCategoryReconciliationResult {
  /** How many of this batch's items even had a resolvable product still missing a category (bounded by this batch alone, never the whole catalogue). */
  checked: number;
  /** How many products this pass actually assigned a category to. */
  updated: number;
}

const EMPTY_RESULT: TargetedCategoryReconciliationResult = { checked: 0, updated: 0 };

interface RawListingRow {
  external_product_id: string;
  product: {
    id: string;
    name: string;
    brand: string | null;
  } | null;
}

/**
 * `itemIds` are Shopee's own external item ids, already known to the queue
 * for every item that resolved an identity this batch (task's own "product
 * IDs touched by this batch" — resolved here via listings.external_product_id,
 * since the queue itself never tracked a database product id at all, and
 * this function avoids touching that shared queue/result plumbing).
 */
export async function reconcileCategoriesForShopeeBatch(itemIds: string[]): Promise<TargetedCategoryReconciliationResult> {
  await requireAdmin();

  const uniqueItemIds = [...new Set(itemIds.filter((id) => id.trim().length > 0))];

  if (uniqueItemIds.length === 0) {
    return EMPTY_RESULT;
  }

  const marketplaceIds = await loadMarketplaceIds();
  const shopeeMarketplaceId = marketplaceIds.get(SHOPEE_MARKETPLACE_SLUG);

  if (shopeeMarketplaceId === undefined) {
    return EMPTY_RESULT;
  }

  const categoryIds = await loadCategoryIds();

  const { data, error } = await supabaseAdmin
    .from("listings")
    .select("external_product_id, product:products!inner ( id, name, brand )")
    .eq("marketplace_id", shopeeMarketplaceId)
    .in("external_product_id", uniqueItemIds)
    .is("product.category_id", null);

  if (error) {
    console.error("[admin-shopee] targeted category reconciliation scan failed:", error.message);

    return EMPTY_RESULT;
  }

  const rows = (data ?? []) as unknown as RawListingRow[];

  // A product can be referenced by more than one row here only in the
  // narrow case of two variants of the same item — dedupe by product id so
  // it is never classified/updated twice in one pass.
  const productsById = new Map<string, { id: string; name: string; brand: string | null }>();

  for (const row of rows) {
    if (row.product) {
      productsById.set(row.product.id, row.product);
    }
  }

  let updated = 0;

  for (const product of productsById.values()) {
    const match = classifyFromProductEvidence({ name: product.name, brand: product.brand });

    if (!match || !categoryIds.has(match.slug)) {
      continue;
    }

    const categoryId = categoryIds.get(match.slug);

    if (!categoryId) {
      continue;
    }

    const { error: updateError } = await supabaseAdmin
      .from("products")
      .update({ category_id: categoryId })
      .eq("id", product.id)
      .is("category_id", null);

    if (updateError) {
      console.error(`[admin-shopee] targeted category reconciliation update failed for product ${product.id}:`, updateError.message);

      continue;
    }

    updated += 1;

    if (process.env.NODE_ENV !== "production") {
      console.log(`[admin-shopee] targeted category reconciliation: ${product.name} -> ${categoryNameForSlug(match.slug)} (${match.source})`);
    }
  }

  return { checked: productsById.size, updated };
}
