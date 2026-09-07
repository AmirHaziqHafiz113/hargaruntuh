import type { ShopeeIntakeActionState } from "@/lib/admin/shopee/types";
import type { AnalyzeShopeeLinkResult } from "@/shopee/types";

/**
 * Decides which result ShopeeIntakeForm should currently display — pure,
 * dependency-free, and deliberately factored OUT of the component so it can
 * be unit-tested in plain Node (this codebase's existing convention: no
 * React rendering is tested under src/, see vitest.config.mts's own doc).
 *
 * A browser-captured analysis, once it has succeeded, ALWAYS takes priority
 * over the original server-side action state — this is what fixes the
 * production incident where a stale NEEDS_PRODUCT_DATA/
 * BROWSER_RESOLUTION_REQUIRED failure banner stayed visible forever, nested
 * around its own "Capture from Shopee" bridge, even after that bridge's
 * child analysis completed successfully. Exactly one of the two is ever
 * shown — never both, never neither once either has a result.
 */
export function selectDisplayResult(actionState: ShopeeIntakeActionState, capturedResult: AnalyzeShopeeLinkResult | null): AnalyzeShopeeLinkResult | null {
  return capturedResult ?? (actionState.status === "result" ? actionState.result : null);
}

/**
 * Extracts the result to report up to the parent (via onCaptured) from a
 * browser-captured analysis's own action state — null when that capture-
 * analysis attempt itself failed or errored, so a failure never overwrites
 * (or clears) whatever is currently displayed.
 */
export function extractCapturedResult(analysisState: ShopeeIntakeActionState): AnalyzeShopeeLinkResult | null {
  return analysisState.status === "result" ? analysisState.result : null;
}
