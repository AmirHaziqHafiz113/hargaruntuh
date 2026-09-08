"use server";

/**
 * Production-safe admin workflow for the one-time product-category
 * reconciliation (see this task's own final report for the full trace).
 *
 * This is the ONLY way the reconciliation should run against production —
 * the existing /api/dev/backfill-product-categories route stays gated on
 * NODE_ENV=development and is never invoked by this panel. Both actions
 * here are `requireAdmin()`-gated exactly like every other admin action in
 * this codebase, and delegate entirely to the existing, already-tested
 * src/ingestion/category-backfill.ts — no second mapper, no second
 * category-assignment algorithm.
 *
 * Dry Run performs zero writes (backfillProductCategories({ dryRun: true })
 * never reaches its own UPDATE branch). Apply requires a separate, explicit
 * server action call — never triggered by rendering or by the dry run
 * itself — matching the task's "apply must require an explicit user click
 * after seeing the dry-run result" requirement.
 */

import { revalidatePath } from "next/cache";

import { categories } from "@/config/categories";
import { backfillProductCategories, type CategoryBackfillResult } from "@/ingestion/category-backfill";
import { requireAdmin } from "@/lib/auth/admin";
import { supabaseAdmin } from "@/lib/supabase-admin";

import {
  type CategoryReconciliationApplyState,
  type CategoryReconciliationDryRunState,
  type CategoryReconciliationExample,
} from "./category-reconciliation-types";

/** Enough to give the admin a concrete sense of what will change, without dumping the entire scan onto the page. */
const MAX_EXAMPLES = 8;

const CATEGORY_NAME_BY_SLUG = new Map<string, string>(categories.map((category) => [category.slug, category.name]));

function toExamples(result: CategoryBackfillResult): CategoryReconciliationExample[] {
  return result.candidates.slice(0, MAX_EXAMPLES).map((candidate) => ({
    productName: candidate.productName,
    categoryName: CATEGORY_NAME_BY_SLUG.get(candidate.matchedCategorySlug) ?? candidate.matchedCategorySlug,
  }));
}

/**
 * Cheap display-only context for the confirmation summary ("Already
 * categorized: N") — never used to decide what Apply touches, purely so the
 * admin sees the full picture (already-categorized + uncategorized) before
 * confirming. A failed count degrades to 0 rather than blocking the dry run
 * itself.
 */
async function countAlreadyCategorizedProducts(): Promise<number> {
  const { count, error } = await supabaseAdmin
    .from("products")
    .select("id", { count: "exact", head: true })
    .not("category_id", "is", null);

  if (error) {
    console.error("[admin-catalog] already-categorized count failed:", error.message);

    return 0;
  }

  return count ?? 0;
}

/**
 * Read-only — scans uncategorized products and reports what the existing
 * mapper would do, without writing anything. Safe to call as often as
 * needed; calling it twice in a row produces the same result (no state is
 * mutated by a dry run).
 */
export async function runCategoryReconciliationDryRunAction(
  _prevState: CategoryReconciliationDryRunState,
  _formData: FormData
): Promise<CategoryReconciliationDryRunState> {
  await requireAdmin();

  try {
    const [result, alreadyCategorized] = await Promise.all([
      backfillProductCategories({ dryRun: true }),
      countAlreadyCategorizedProducts(),
    ]);

    return {
      status: "ok",
      alreadyCategorized,
      scanned: result.scanned,
      matched: result.candidates.length,
      unmatched: result.scanned - result.candidates.length,
      examples: toExamples(result),
    };
  } catch (error) {
    console.error("[admin-catalog] category reconciliation dry run threw unexpectedly:", error);

    return { status: "error", message: "Could not run the category reconciliation dry run right now." };
  }
}

/**
 * The only code path that actually writes category_id for existing
 * products. Only ever updates rows the underlying scan re-confirms are
 * still category_id IS NULL at write time (see category-backfill.ts) — an
 * existing valid category is never touched, and running this twice in a
 * row is safe (the second run finds nothing left to match).
 */
export async function applyCategoryReconciliationAction(
  _prevState: CategoryReconciliationApplyState,
  _formData: FormData
): Promise<CategoryReconciliationApplyState> {
  await requireAdmin();

  try {
    const result = await backfillProductCategories({ dryRun: false });
    const skipped = result.candidates.length - result.applied;
    const stillUncategorized = result.scanned - result.applied;

    revalidatePath("/admin/products");
    revalidatePath("/");
    revalidatePath("/products");

    for (const slug of new Set(result.candidates.map((candidate) => candidate.matchedCategorySlug))) {
      revalidatePath(`/category/${slug}`);
    }

    return { status: "ok", updated: result.applied, skipped, stillUncategorized };
  } catch (error) {
    console.error("[admin-catalog] category reconciliation apply threw unexpectedly:", error);

    return { status: "error", message: "Could not apply category reconciliation right now." };
  }
}
