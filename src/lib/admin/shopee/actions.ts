"use server";

/**
 * Admin server action for the manual Shopee affiliate-link intake flow
 * (/admin/sources/shopee). Thin by design: validate the one form field,
 * delegate entirely to analyzeShopeeAffiliateLink (src/shopee/analyze.ts),
 * and revalidate the admin surfaces a resulting deal would show up on.
 *
 * Deliberately separate from src/lib/admin/imports/actions.ts and
 * src/lib/admin/retailers/actions.ts — this is NOT the website Retailer
 * Scout/import pipeline, and must not be wired into it.
 */

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth/admin";
import { analyzeShopeeAffiliateLink } from "@/shopee/analyze";
import type { AnalyzeShopeeLinkResult } from "@/shopee/types";

import { type ShopeeIntakeActionState } from "./types";

const MAX_URL_LENGTH = 2048;

export async function analyzeShopeeLinkAction(
  _prevState: ShopeeIntakeActionState,
  formData: FormData
): Promise<ShopeeIntakeActionState> {
  await requireAdmin();

  const raw = formData.get("affiliateUrl");
  const affiliateUrl = typeof raw === "string" ? raw.trim() : "";

  if (affiliateUrl.length === 0) {
    return { status: "error", message: "Paste a Shopee affiliate link first." };
  }

  if (affiliateUrl.length > MAX_URL_LENGTH) {
    return { status: "error", message: "That link is too long." };
  }

  let result: AnalyzeShopeeLinkResult;

  try {
    result = await analyzeShopeeAffiliateLink(affiliateUrl);
  } catch (error) {
    console.error("[admin-shopee] analysis threw unexpectedly:", error);

    return { status: "error", message: "Something went wrong analysing this link. Please try again." };
  }

  if (result.status === "STRONG_DEAL" || result.status === "ALREADY_EXISTS") {
    revalidatePath("/admin/deals");
  }

  return { status: "result", result };
}
