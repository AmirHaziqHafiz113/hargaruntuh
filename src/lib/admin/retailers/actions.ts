"use server";

/**
 * "Add Retailer" admin action for /admin/sources (Promo Discovery Phase 1).
 *
 * Calls requireAdmin() first, same rule as every other action in this admin
 * area — the (protected) route group's layout gates the PAGE, but a Server
 * Action is its own entry point. Everything else is delegated to
 * src/operations/retailers/onboard.ts, which owns validation, identity
 * resolution, and the actual writes; this file only translates browser
 * FormData into that call and its typed result into display text.
 */

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth/admin";
import { onboardRetailer } from "@/operations/retailers/onboard";

import { type AddRetailerActionState } from "./types";

const GENERIC_ERROR: AddRetailerActionState = {
  status: "error",
  message: "Could not add retailer. Please try again.",
};

function revalidateAfterOnboarding(): void {
  revalidatePath("/admin");
  revalidatePath("/admin/sources");
}

export async function addRetailerAction(
  _prevState: AddRetailerActionState,
  formData: FormData
): Promise<AddRetailerActionState> {
  await requireAdmin();

  const rawName = formData.get("name");
  const rawRootUrl = formData.get("rootUrl");

  const result = await onboardRetailer({
    name: typeof rawName === "string" ? rawName : "",
    rootUrl: typeof rawRootUrl === "string" ? rawRootUrl : "",
  });

  switch (result.status) {
    case "created":
      revalidateAfterOnboarding();

      return {
        status: "ok",
        message: `${result.dataSourceName} added. Product discovery will be configured in a later phase.`,
      };
    case "already_exists":
      return { status: "ok", message: "Retailer already exists." };
    case "invalid":
    case "conflict":
      return { status: "error", message: result.reason };
    case "error":
      return GENERIC_ERROR;
  }
}
