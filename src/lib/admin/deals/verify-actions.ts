"use server";

/**
 * "Verify Deal" admin Server Action for a website deal candidate.
 *
 * Deliberately thin: requireAdmin(), validate the id shape, delegate
 * entirely to verifyWebsiteDealCandidate() (src/deals/verify-website-candidate.ts),
 * map its typed result to safe display text. All eligibility/verification
 * logic lives in that one module — never duplicated here.
 */

import { revalidatePath } from "next/cache";

import { verifyWebsiteDealCandidate, type VerificationEligibilityFailureReason } from "@/deals";
import { isValidUuid } from "@/lib/admin/deals/validation";
import { requireAdmin } from "@/lib/auth/admin";

import type { VerifyDealActionState } from "./types";

const NOT_FOUND: VerifyDealActionState = { status: "error", message: "Deal not found." };

const NOT_ELIGIBLE_MESSAGES: Record<VerificationEligibilityFailureReason, string> = {
  not_found: "Deal not found.",
  not_candidate: "Only a candidate deal can be verified.",
  not_automated: "This deal is manually managed and cannot be auto-verified.",
  not_website_source: "Verification only applies to Website (web-crawl) deals.",
  listing_inactive: "This listing is no longer active.",
  source_inactive: "This retailer source is no longer active.",
  source_misconfigured: "This retailer source is not configured for verification.",
};

/**
 * Every completed verification can change this deal's status (verified ->
 * active, price-recovered -> expired) or the listing's own price
 * (price-changed-further -> refreshed via the existing ingestion path), so
 * every admin/public surface those could affect is revalidated — the exact
 * same set src/lib/admin/deals/actions.ts's moderation actions already use.
 */
function revalidateDealSurfaces(): void {
  revalidatePath("/admin/deals");
  revalidatePath("/");
  revalidatePath("/deals");
  revalidatePath("/products");
}

export async function verifyDealAction(
  dealId: string,
  _prevState: VerifyDealActionState,
  _formData: FormData
): Promise<VerifyDealActionState> {
  await requireAdmin();

  if (!isValidUuid(dealId)) {
    return NOT_FOUND;
  }

  const outcome = await verifyWebsiteDealCandidate(dealId);

  if (outcome.status === "not_eligible") {
    return { status: "not_eligible", message: NOT_ELIGIBLE_MESSAGES[outcome.reason] };
  }

  revalidateDealSurfaces();

  const { result } = outcome;

  return {
    status: "result",
    outcome: result.outcome,
    reason: result.reason,
    previousObservedPrice: result.facts.previousObservedPrice,
    candidatePrice: result.facts.candidatePrice,
    refetchedPrice: result.facts.refetchedPrice,
    productConfirmed: result.facts.productConfirmed,
    identityMatched: result.facts.identityMatched,
    judgeVerdict: result.facts.judgeVerdict,
    judgeScore: result.facts.judgeScore,
  };
}
