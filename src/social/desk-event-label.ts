/**
 * Daily Social Deal Desk — the event label shown on a carousel card (task
 * section 9: "NEW TODAY", "PRICE DROP TODAY", etc.) and the underlying
 * event-type classification (task section 2/3: deriveSocialEligibilityEvent).
 *
 * Pure, deterministic, no DeepSeek. Deliberately reuses the SAME facts
 * src/social/sale-event.ts's evaluateSaleEventEligibility already computed
 * to decide a campaign was eligible in the first place — this module never
 * re-derives eligibility, only LABELS an already-eligible campaign for
 * display. A campaign that reached this classifier is, by construction,
 * already a genuine new social event (never a naive `deal.created_at ===
 * today`).
 */

export const SOCIAL_DESK_EVENT_TYPES = [
  "NEW_QUALIFIED_DEAL",
  "PRICE_DROP_TODAY",
  "NEW_SHOPEE_QUALIFIED_TODAY",
  "DEAL_BECAME_ACTIVE_TODAY",
  "MATERIAL_DEAL_IMPROVEMENT",
] as const;
export type SocialDeskEventType = (typeof SOCIAL_DESK_EVENT_TYPES)[number];

export interface DeriveSocialEventTypeInput {
  /** True when this product had NO prior published campaign at all (evaluateSaleEventEligibility's "first time eligible" branch). */
  isFirstCampaignForProduct: boolean;
  /** True when the deal now qualifying is a DIFFERENT deal than the last published campaign's (CASE A in evaluateSaleEventEligibility) — a genuinely new sale episode, not a repost of the same one. */
  isDifferentDealThanLastPublished: boolean;
  /** True when the SAME deal is being reposted because its price dropped materially since the last published campaign (CASE B). */
  isMaterialRepost: boolean;
  /** True when this candidate's source is Shopee (vs a trusted retailer). */
  isShopee: boolean;
}

/**
 * ONE deterministic classification per eligible campaign — never DeepSeek,
 * never guessed. Order matters: a material repost of the SAME deal is
 * always PRICE_DROP_TODAY (the price movement IS the story), even if the
 * source happens to be Shopee — SHOPEE-specific labeling only applies to a
 * genuinely first-time/new-episode Shopee campaign.
 */
export function deriveSocialEventType(input: DeriveSocialEventTypeInput): SocialDeskEventType {
  if (input.isMaterialRepost) {
    return "PRICE_DROP_TODAY";
  }

  if (input.isFirstCampaignForProduct) {
    return input.isShopee ? "NEW_SHOPEE_QUALIFIED_TODAY" : "NEW_QUALIFIED_DEAL";
  }

  if (input.isDifferentDealThanLastPublished) {
    return "DEAL_BECAME_ACTIVE_TODAY";
  }

  return "MATERIAL_DEAL_IMPROVEMENT";
}

const EVENT_LABELS: Record<SocialDeskEventType, string> = {
  NEW_QUALIFIED_DEAL: "NEW TODAY",
  PRICE_DROP_TODAY: "PRICE DROP TODAY",
  NEW_SHOPEE_QUALIFIED_TODAY: "SHOPEE FIND",
  DEAL_BECAME_ACTIVE_TODAY: "NEW TODAY",
  MATERIAL_DEAL_IMPROVEMENT: "PRICE DROP TODAY",
};

export function socialDeskEventLabel(eventType: SocialDeskEventType): string {
  return EVENT_LABELS[eventType];
}
