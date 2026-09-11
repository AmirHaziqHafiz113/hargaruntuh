"use server";

/**
 * Admin "Potential Duplicates" merge action (task Part C section 14).
 * Requires explicit confirmation — never invoked automatically by the
 * duplicate-candidate scan itself (find-potential-duplicates.ts is
 * read-only, see section 13).
 */

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth/admin";
import { mergeProducts } from "@/catalog/product-identity/merge-products";

export interface MergeDuplicateProductsActionResult {
  status: "ok" | "error";
  message: string;
}

export async function mergeDuplicateProductsAction(survivorId: string, loserId: string): Promise<MergeDuplicateProductsActionResult> {
  await requireAdmin();

  const result = await mergeProducts(survivorId, loserId);

  if (result.status === "ok") {
    revalidatePath("/admin/products");
    revalidatePath("/admin/products/duplicates");

    return { status: "ok", message: `Merged. ${result.reparentedListings} listing(s) moved to the surviving product.` };
  }

  return { status: "error", message: result.reason };
}
