/**
 * Safe existing-product merge (task Part C section 14). Never called
 * automatically — only from an explicit Admin "Merge" action after a human
 * confirms two Potential Duplicates candidates are the same product.
 *
 * Re-parents every FK the audit found pointing at `products.id`:
 *   listings.product_id        (CASCADE  — must move, never cascade-delete)
 *   price_alerts.product_id    (RESTRICT — must move before archive)
 *   social_posts.product_id    (RESTRICT — must move before archive)
 *   affiliate_clicks.product_id (SET NULL — moved too, so click history
 *                                stays attributed to the surviving product)
 * Everything else (price_history, deals) hangs off `listings.id`, not
 * `products.id` directly — re-parenting listings already carries it along.
 *
 * The loser product is ARCHIVED (`status = 'archived'`, the existing
 * product-lifecycle column — no migration), never hard-deleted — no
 * historical record is ever lost.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

export type MergeProductsResult =
  | { status: "ok"; survivorId: string; archivedId: string; reparentedListings: number }
  | { status: "conflict"; reason: string }
  | { status: "error"; reason: string };

interface ProductLifecycleRow {
  id: string;
  status: string;
}

/**
 * `listings.marketplace_id + external_product_id + external_variant_id` is
 * globally unique and does NOT include `product_id` — re-parenting a
 * listing's `product_id` can never collide with that constraint, because
 * the constraint doesn't look at `product_id` at all. The only real
 * pre-flight check is therefore: both products still exist and neither is
 * already archived (merging an already-archived product would silently
 * hide a previous merge decision).
 */
export async function mergeProducts(survivorId: string, loserId: string): Promise<MergeProductsResult> {
  if (survivorId === loserId) {
    return { status: "conflict", reason: "Survivor and duplicate must be different products." };
  }

  const { data: rows, error: fetchError } = await supabaseAdmin
    .from("products")
    .select("id, status")
    .in("id", [survivorId, loserId]);

  if (fetchError) {
    return { status: "error", reason: fetchError.message };
  }

  const byId = new Map(((rows ?? []) as ProductLifecycleRow[]).map((row) => [row.id, row]));
  const survivor = byId.get(survivorId);
  const loser = byId.get(loserId);

  if (!survivor || !loser) {
    return { status: "conflict", reason: "Both products must exist to merge." };
  }

  if (survivor.status === "archived" || loser.status === "archived") {
    return { status: "conflict", reason: "One of these products is already archived — it may already have been merged." };
  }

  const { data: listingRows, error: listingSelectError } = await supabaseAdmin
    .from("listings")
    .select("id")
    .eq("product_id", loserId);

  if (listingSelectError) {
    return { status: "error", reason: listingSelectError.message };
  }

  const reparentedListings = (listingRows ?? []).length;

  const reparentSteps: Array<{ table: string; column: string }> = [
    { table: "listings", column: "product_id" },
    { table: "price_alerts", column: "product_id" },
    { table: "social_posts", column: "product_id" },
    { table: "affiliate_clicks", column: "product_id" },
  ];

  for (const step of reparentSteps) {
    const { error } = await supabaseAdmin.from(step.table).update({ [step.column]: survivorId }).eq(step.column, loserId);

    if (error) {
      return { status: "error", reason: `Failed to re-parent ${step.table}.${step.column}: ${error.message}` };
    }
  }

  const { error: archiveError } = await supabaseAdmin
    .from("products")
    .update({ status: "archived", updated_at: new Date().toISOString() })
    .eq("id", loserId);

  if (archiveError) {
    return { status: "error", reason: `Re-parenting succeeded but archiving the duplicate failed: ${archiveError.message}` };
  }

  return { status: "ok", survivorId, archivedId: loserId, reparentedListings };
}
