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
import { analyzeCapturedShopeeFacts } from "@/shopee/analyze-captured";
import { analyzeShopeeAffiliateLink } from "@/shopee/analyze";
import type { AnalyzeShopeeLinkResult } from "@/shopee/types";
import type { RawCapturedShopeeFacts } from "@/shopee/validate-captured-facts";

import { type ShopeeIntakeActionState } from "./types";

const MAX_URL_LENGTH = 2048;

/**
 * Shared body behind both `analyzeShopeeLinkAction` (bound to the single-link
 * `<form>`) and `analyzeShopeeLinkForQueueAction` (called imperatively, one
 * call per queue item — see useShopeeQueue.ts) — the exact same validation,
 * the exact same call into `analyzeShopeeAffiliateLink`, the exact same
 * revalidation. Neither caller re-implements any of this.
 */
async function runAnalyzeShopeeLink(rawAffiliateUrl: string): Promise<ShopeeIntakeActionState> {
  const affiliateUrl = typeof rawAffiliateUrl === "string" ? rawAffiliateUrl.trim() : "";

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

export async function analyzeShopeeLinkAction(
  _prevState: ShopeeIntakeActionState,
  formData: FormData
): Promise<ShopeeIntakeActionState> {
  await requireAdmin();

  const raw = formData.get("affiliateUrl");

  return runAnalyzeShopeeLink(typeof raw === "string" ? raw : "");
}

/**
 * The bulk-queue's per-item entry point (task Part A section 6: "reuse the
 * existing proven flow") — a plain callable action (not `<form action>`
 * bound, since useShopeeQueue.ts drives this programmatically, one item at
 * a time) around the exact same `runAnalyzeShopeeLink` the single-link form
 * uses. No second analysis implementation.
 */
export async function analyzeShopeeLinkForQueueAction(affiliateUrl: string): Promise<ShopeeIntakeActionState> {
  await requireAdmin();

  return runAnalyzeShopeeLink(affiliateUrl);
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
  capture: RawCapturedShopeeFacts,
  /**
   * File-import identity hardening (task: "removing affiliate shortlinks
   * from the browser-capture path") — passed only for a file-imported
   * item whose Product Link already gave a verified expected identity (see
   * shopee-queue-controller.ts's `trustedFileIdentity`). When present,
   * `analyzeCapturedShopeeFacts` skips its own `resolveShopeeAffiliateLink`
   * re-resolution of the Offer Link entirely (zero network calls) and
   * verifies the capture directly against this identity instead. Absent
   * for the single-link intake form and paste-mode queue items, which
   * fall through to the existing, unchanged resolve-and-compare behaviour.
   */
  trustedIdentity?: { shopId: string; itemId: string }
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
    result = await analyzeCapturedShopeeFacts({ affiliateUrl: trimmedUrl, capture, trustedIdentity });
  } catch (error) {
    console.error("[admin-shopee] captured-facts analysis threw unexpectedly:", error);

    return { status: "error", message: "Something went wrong analysing the captured product. Please try again." };
  }

  if (result.status === "STRONG_DEAL" || result.status === "ALREADY_EXISTS") {
    revalidatePath("/admin/deals");
  }

  return { status: "result", result };
}
