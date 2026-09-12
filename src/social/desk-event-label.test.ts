import { describe, expect, it } from "vitest";

import { deriveSocialEventType, socialDeskEventLabel } from "./desk-event-label";

describe("deriveSocialEventType", () => {
  it("A first-time qualifying retailer deal is NEW_QUALIFIED_DEAL", () => {
    const type = deriveSocialEventType({
      isFirstCampaignForProduct: true,
      isDifferentDealThanLastPublished: false,
      isMaterialRepost: false,
      isShopee: false,
    });

    expect(type).toBe("NEW_QUALIFIED_DEAL");
  });

  it("D: a first-time qualifying Shopee deal is NEW_SHOPEE_QUALIFIED_TODAY", () => {
    const type = deriveSocialEventType({
      isFirstCampaignForProduct: true,
      isDifferentDealThanLastPublished: false,
      isMaterialRepost: false,
      isShopee: true,
    });

    expect(type).toBe("NEW_SHOPEE_QUALIFIED_TODAY");
  });

  it("C/F: a materially cheaper repost (retailer or Shopee) is PRICE_DROP_TODAY", () => {
    const retailer = deriveSocialEventType({
      isFirstCampaignForProduct: false,
      isDifferentDealThanLastPublished: false,
      isMaterialRepost: true,
      isShopee: false,
    });
    const shopee = deriveSocialEventType({
      isFirstCampaignForProduct: false,
      isDifferentDealThanLastPublished: false,
      isMaterialRepost: true,
      isShopee: true,
    });

    expect(retailer).toBe("PRICE_DROP_TODAY");
    expect(shopee).toBe("PRICE_DROP_TODAY");
  });

  it("a new, different deal replacing an earlier published one is DEAL_BECAME_ACTIVE_TODAY", () => {
    const type = deriveSocialEventType({
      isFirstCampaignForProduct: false,
      isDifferentDealThanLastPublished: true,
      isMaterialRepost: false,
      isShopee: false,
    });

    expect(type).toBe("DEAL_BECAME_ACTIVE_TODAY");
  });

  it("every event type has a display label", () => {
    expect(socialDeskEventLabel("NEW_QUALIFIED_DEAL")).toBeTruthy();
    expect(socialDeskEventLabel("PRICE_DROP_TODAY")).toBeTruthy();
    expect(socialDeskEventLabel("NEW_SHOPEE_QUALIFIED_TODAY")).toBeTruthy();
    expect(socialDeskEventLabel("DEAL_BECAME_ACTIVE_TODAY")).toBeTruthy();
    expect(socialDeskEventLabel("MATERIAL_DEAL_IMPROVEMENT")).toBeTruthy();
  });
});
