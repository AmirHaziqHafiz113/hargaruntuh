"use server";

/**
 * Admin "Edit Product" — task Part A section 6.
 *
 * Only ever touches safe factual/catalog fields: product display name,
 * brand, category, image, and — on a specific listing — its canonical
 * product URL and affiliate URL. Deliberately does NOT expose any field for
 * AI score, verified benchmark price, historical observed prices, or deal
 * qualification reason — those remain system-generated facts, never
 * hand-edited (no form field exists for them at all, so there is nothing
 * for a client to even attempt to submit for them).
 */

import { revalidatePath } from "next/cache";

import { loadCategoryIds } from "@/ingestion/repository";
import { requireAdmin } from "@/lib/auth/admin";
import { supabaseAdmin } from "@/lib/supabase-admin";

import type { UpdateProductActionState } from "./update-product-types";

function readTrimmed(formData: FormData, field: string): string {
  const value = formData.get(field);

  return typeof value === "string" ? value.trim() : "";
}

function revalidateProductSurfaces(productId: string): void {
  revalidatePath("/admin/products");
  revalidatePath(`/admin/products/${productId}/edit`);
  revalidatePath("/");
  revalidatePath("/products");
  revalidatePath("/deals");
  revalidatePath("/search");
}

export async function updateProductAction(
  productId: string,
  _prevState: UpdateProductActionState,
  formData: FormData
): Promise<UpdateProductActionState> {
  await requireAdmin();

  const name = readTrimmed(formData, "name");
  const brand = readTrimmed(formData, "brand");
  const imageUrl = readTrimmed(formData, "imageUrl");
  const categorySlug = readTrimmed(formData, "categorySlug");

  if (!name) {
    return { status: "error", message: "Product name is required." };
  }

  try {
    let categoryId: string | null = null;

    if (categorySlug) {
      const categoryIds = await loadCategoryIds();
      categoryId = categoryIds.get(categorySlug) ?? null;

      if (categoryId === null) {
        return { status: "error", message: "Unknown category." };
      }
    }

    const { error } = await supabaseAdmin
      .from("products")
      .update({
        name,
        brand: brand || null,
        image_url: imageUrl || null,
        category_id: categoryId,
      })
      .eq("id", productId);

    if (error) {
      console.error("[admin-catalog] product update failed:", error.message);

      return { status: "error", message: "Could not update this product." };
    }

    revalidateProductSurfaces(productId);

    return { status: "ok", message: "Product updated." };
  } catch (error) {
    console.error("[admin-catalog] product update threw unexpectedly:", error);

    return { status: "error", message: "Something went wrong updating this product." };
  }
}

export async function updateListingUrlsAction(
  listingId: string,
  _prevState: UpdateProductActionState,
  formData: FormData
): Promise<UpdateProductActionState> {
  await requireAdmin();

  const productUrl = readTrimmed(formData, "productUrl");
  const affiliateUrl = readTrimmed(formData, "affiliateUrl");

  try {
    new URL(productUrl);
  } catch {
    return { status: "error", message: "A valid canonical product URL is required." };
  }

  if (affiliateUrl) {
    try {
      new URL(affiliateUrl);
    } catch {
      return { status: "error", message: "The affiliate URL isn't a valid URL." };
    }
  }

  try {
    const { error } = await supabaseAdmin
      .from("listings")
      .update({ product_url: productUrl, affiliate_url: affiliateUrl || null })
      .eq("id", listingId);

    if (error) {
      console.error("[admin-catalog] listing URL update failed:", error.message);

      return { status: "error", message: "Could not update this listing." };
    }

    revalidatePath("/admin/products");
    revalidatePath("/admin/listings");

    return { status: "ok", message: "Listing updated." };
  } catch (error) {
    console.error("[admin-catalog] listing URL update threw unexpectedly:", error);

    return { status: "error", message: "Something went wrong updating this listing." };
  }
}
