/**
 * Whether to record ONE more `affiliate_clicks` row for a listing — never
 * whether to redirect (see src/app/go/[listingId]/route.ts, which always
 * redirects once a listing resolves, regardless of this function's
 * result). This is the "clean policy boundary so suspicious/repeated
 * traffic can eventually skip recording" the task asks for.
 *
 * Fails OPEN (returns true — "yes, record it") on any limiter error,
 * unlike a security-relevant check like human verification: suppressing a
 * click recording is a privacy/cost optimization, never an authorization
 * boundary, so a limiter hiccup should never silently under-count
 * analytics either — recording a few extra rows during a rare failure is
 * harmless; refusing to record real clicks because of an unrelated glitch
 * would quietly degrade the deal-quality signal this data feeds
 * (src/deals/evaluate.ts). See go_click_tracking's own policy doc
 * (src/security/public-actions/policies.ts) for why the limit itself is
 * keyed by listing id, never visitor identity.
 */

import { InMemoryRateLimiter } from "@/security/public-actions/in-memory-rate-limiter";
import { RATE_LIMIT_POLICIES } from "@/security/public-actions/policies";
import type { PublicActionRateLimiter } from "@/security/public-actions/rate-limiter";

const defaultLimiter: PublicActionRateLimiter = new InMemoryRateLimiter();

export async function shouldRecordAffiliateClick(
  listingId: string,
  now: Date = new Date(),
  limiter: PublicActionRateLimiter = defaultLimiter
): Promise<boolean> {
  try {
    const result = await limiter.checkAndConsume(
      { action: "go_click_tracking", identifier: listingId, now },
      RATE_LIMIT_POLICIES.go_click_tracking
    );

    return result.allowed;
  } catch (error) {
    console.error("[go] click-recording policy check threw:", error);

    return true;
  }
}
