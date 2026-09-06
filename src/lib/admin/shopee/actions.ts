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
import { analyzeCartCapturedShopeeFacts } from "@/shopee/analyze-cart-captured";
import { analyzeCapturedShopeeFacts } from "@/shopee/analyze-captured";
import { analyzeShopeeAffiliateLink } from "@/shopee/analyze";
import type { AnalyzeShopeeLinkResult } from "@/shopee/types";
import type { RawCapturedShopeeFacts } from "@/shopee/validate-captured-facts";
import type { RawShopeeCartFacts } from "@/shopee/validate-cart-facts";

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

/**
 * Server-side trust boundary for the browser-capture bridge (task section
 * 11) — called directly from ShopeeIntakeForm (not via a `<form action>`
 * submission, since the captured facts arrive from a `window.postMessage`
 * bridge to the extension, not from typed form fields) once the admin has
 * reviewed the captured facts. `capture` is passed straight through to
 * analyzeCapturedShopeeFacts, which treats every field as untrusted and
 * re-validates it — this action itself only checks the one thing it owns
 * directly: the affiliate URL string.
 */
export async function analyzeCapturedShopeeLinkAction(
  affiliateUrl: string,
  capture: RawCapturedShopeeFacts
): Promise<ShopeeIntakeActionState> {
  await requireAdmin();

  const trimmedUrl = typeof affiliateUrl === "string" ? affiliateUrl.trim() : "";

  if (trimmedUrl.length === 0) {
    return { status: "error", message: "Missing affiliate link — start the analysis again." };
  }

  if (trimmedUrl.length > MAX_URL_LENGTH) {
    return { status: "error", message: "That link is too long." };
  }

  let result: AnalyzeShopeeLinkResult;

  try {
    result = await analyzeCapturedShopeeFacts({ affiliateUrl: trimmedUrl, capture });
  } catch (error) {
    console.error("[admin-shopee] captured-facts analysis threw unexpectedly:", error);

    return { status: "error", message: "Something went wrong analysing the captured product. Please try again." };
  }

  if (result.status === "STRONG_DEAL" || result.status === "ALREADY_EXISTS") {
    revalidatePath("/admin/deals");
  }

  return { status: "result", result };
}

/**
 * Server-side trust boundary for the CART-DISCOUNT evidence path (task:
 * "we discovered an IMPORTANT real Shopee pricing case") — used only when
 * the product-page evidence path already reported NOT_A_DEAL /
 * NO_REFERENCE_PRICE. `title`/`imageUrl` are passed straight through from
 * whatever the admin's client already established in that earlier step
 * (never re-read from the cart); `cart` is passed straight through to
 * analyzeCartCapturedShopeeFacts, which re-validates every field and
 * re-derives every arithmetic relationship itself (never trusting the
 * extension's own conclusions).
 */
export async function analyzeCartCapturedShopeeLinkAction(
  affiliateUrl: string,
  title: string,
  imageUrl: string | null,
  cart: RawShopeeCartFacts
): Promise<ShopeeIntakeActionState> {
  await requireAdmin();

  const trimmedUrl = typeof affiliateUrl === "string" ? affiliateUrl.trim() : "";

  if (trimmedUrl.length === 0) {
    return { status: "error", message: "Missing affiliate link — start the analysis again." };
  }

  if (trimmedUrl.length > MAX_URL_LENGTH) {
    return { status: "error", message: "That link is too long." };
  }

  let cartResult: AnalyzeShopeeLinkResult;

  try {
    cartResult = await analyzeCartCapturedShopeeFacts({ affiliateUrl: trimmedUrl, title, imageUrl, cart });
  } catch (error) {
    console.error("[admin-shopee] cart-captured-facts analysis threw unexpectedly:", error);

    return { status: "error", message: "Something went wrong analysing the cart discount. Please try again." };
  }

  if (cartResult.status === "STRONG_DEAL" || cartResult.status === "ALREADY_EXISTS") {
    revalidatePath("/admin/deals");
  }

  return { status: "result", result: cartResult };
}
