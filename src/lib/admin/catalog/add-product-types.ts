/**
 * State shape for the admin "Add Product" action. Kept separate from
 * add-product-actions.ts — see product-lifecycle-types.ts's own doc for why
 * a "use server" file cannot export a plain constant.
 */

/**
 * What actually happened, using the EXISTING result vocabulary rather than
 * a new one invented for this form:
 *   - "qualified_active_deal": the existing pipeline (Shopee's
 *     runShopeeDealPipeline, unmodified) decided this qualifies — a normal
 *     active deal now exists, exactly as if analysed from the dedicated
 *     Shopee intake page.
 *   - "recent_analysis_reused": the cross-batch cost-optimization
 *     short-circuit (task Part B) recognized this exact product/price/
 *     benchmark had already been analysed recently and reused that result —
 *     no new Tavily/DeepSeek call.
 *   - "not_qualifying": the existing pipeline ran and decided this is not
 *     (or no longer) a qualifying deal — the factual product/listing is
 *     still stored, never publicly shown as a deal.
 *   - "analysis_unavailable": Cheapskit has no automated analysis path for
 *     this source (or Shopee extraction failed for this specific link) —
 *     factual product/listing stored where possible, no deal fabricated.
 */
export type AddProductOutcome = "qualified_active_deal" | "recent_analysis_reused" | "not_qualifying" | "analysis_unavailable";

export interface AddProductActionState {
  status: "idle" | "ok" | "error";
  message?: string;
  productId?: string;
  listingId?: string;
  dealId?: string;
  outcome?: AddProductOutcome;
}

export const IDLE_ADD_PRODUCT_STATE: AddProductActionState = { status: "idle" };
