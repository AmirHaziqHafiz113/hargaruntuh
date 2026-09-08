"use server";

/**
 * Admin product lifecycle: Hide / Unhide / Archive / Restore
 * (migration 0025_product_lifecycle_status.sql — additive `products.status`
 * column, not yet applied to production; see this task's own final report).
 *
 * Every action here is `requireAdmin()`-gated, exactly like every other
 * admin mutation in this codebase, and touches ONLY `products.status` — no
 * cascade to listings/deals/price_history, ever. Each transition is
 * validated server-side (never trusts the client's idea of the current
 * status) and applied with an optimistic `.eq("status", from)` guard, the
 * same concurrency-safety pattern src/lib/admin/deals/actions.ts already
 * uses for deal-status transitions.
 *
 * Hide (active -> hidden): the product stays visible in the admin's normal
 * product view, but disappears from every public surface.
 * Unhide (hidden -> active): reverses Hide. Never re-judges or republishes
 * any deal — the product's existing deal state (if any) is untouched.
 * Archive (active|hidden -> archived): stronger than Hide — also excluded
 * from the admin's own normal/default product view (visible only via the
 * explicit Archived filter).
 * Restore (archived -> active): reverses Archive.
 */

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth/admin";
import { supabaseAdmin } from "@/lib/supabase-admin";

import type { ProductLifecycleActionState } from "./product-lifecycle-types";
import type { ProductStatus } from "./types";

function revalidatePublicSurfaces(): void {
  revalidatePath("/admin/products");
  revalidatePath("/");
  revalidatePath("/products");
  revalidatePath("/deals");
  revalidatePath("/search");
}

async function changeProductStatus(
  productId: string,
  allowedFrom: readonly ProductStatus[],
  target: ProductStatus
): Promise<ProductLifecycleActionState> {
  await requireAdmin();

  try {
    const { data, error: readError } = await supabaseAdmin.from("products").select("status").eq("id", productId).maybeSingle();

    if (readError) {
      console.error("[admin-catalog] product status read failed:", readError.message);

      return { status: "error", message: "Could not read this product's current status." };
    }

    if (!data) {
      return { status: "error", message: "Product not found." };
    }

    const currentStatus = (data as { status: string }).status as ProductStatus;

    if (!allowedFrom.includes(currentStatus)) {
      return { status: "error", message: `This product is currently "${currentStatus}" — that action isn't available from here.` };
    }

    const { error } = await supabaseAdmin
      .from("products")
      .update({ status: target })
      .eq("id", productId)
      .eq("status", currentStatus);

    if (error) {
      console.error("[admin-catalog] product status update failed:", error.message);

      return { status: "error", message: "Could not update this product's status." };
    }

    revalidatePublicSurfaces();

    return { status: "ok" };
  } catch (error) {
    console.error("[admin-catalog] product status change threw unexpectedly:", error);

    return { status: "error", message: "Something went wrong changing this product's status." };
  }
}

export async function hideProductAction(
  productId: string,
  _prevState: ProductLifecycleActionState,
  _formData: FormData
): Promise<ProductLifecycleActionState> {
  return changeProductStatus(productId, ["active"], "hidden");
}

export async function unhideProductAction(
  productId: string,
  _prevState: ProductLifecycleActionState,
  _formData: FormData
): Promise<ProductLifecycleActionState> {
  return changeProductStatus(productId, ["hidden"], "active");
}

export async function archiveProductAction(
  productId: string,
  _prevState: ProductLifecycleActionState,
  _formData: FormData
): Promise<ProductLifecycleActionState> {
  return changeProductStatus(productId, ["active", "hidden"], "archived");
}

export async function restoreProductAction(
  productId: string,
  _prevState: ProductLifecycleActionState,
  _formData: FormData
): Promise<ProductLifecycleActionState> {
  return changeProductStatus(productId, ["archived"], "active");
}
