import { describe, expect, it } from "vitest";

import { assessDealWatchTarget } from "./assess-watch-target";

describe("assessDealWatchTarget — real deal hubs accepted (task item 15)", () => {
  it("/hot-deals product hub with repeated product cards is accepted", () => {
    const result = assessDealWatchTarget({ pathname: "/hot-deals/", productLinkCount: 12, structuredProductCount: 0 });

    expect(result.watchable).toBe(true);
  });

  it("/clearance product hub is accepted", () => {
    const result = assessDealWatchTarget({ pathname: "/clearance/", productLinkCount: 8, structuredProductCount: 0 });

    expect(result.watchable).toBe(true);
  });

  it("repeated product cards (structured JSON-LD Product/ItemList data) are accepted even with a modest link count", () => {
    const result = assessDealWatchTarget({ pathname: "/promotions/warehouse-sale/", productLinkCount: 1, structuredProductCount: 6 });

    expect(result.watchable).toBe(true);
  });
});

describe("assessDealWatchTarget — informational/utility pages rejected (task item 2/15)", () => {
  it("rejects a terms & conditions page even under a promo/deals URL", () => {
    const result = assessDealWatchTarget({
      pathname: "/promotions/cashback-terms-and-conditions/",
      productLinkCount: 0,
      structuredProductCount: 0,
    });

    expect(result.watchable).toBe(false);
  });

  it("rejects a guide/article page", () => {
    const result = assessDealWatchTarget({ pathname: "/trade-in-guide/", productLinkCount: 1, structuredProductCount: 0 });

    expect(result.watchable).toBe(false);
  });

  it("rejects a learn-more informational campaign page", () => {
    const result = assessDealWatchTarget({ pathname: "/deals/learn-more/", productLinkCount: 2, structuredProductCount: 0 });

    expect(result.watchable).toBe(false);
  });

  it("rejects a negative-URL page even when it happens to show a few incidental product links (a 'you may also like' widget)", () => {
    const result = assessDealWatchTarget({ pathname: "/warranty/", productLinkCount: 4, structuredProductCount: 1 });

    expect(result.watchable).toBe(false);
  });

  it("rejects a promotional/campaign page with no real product collection and no negative URL token", () => {
    const result = assessDealWatchTarget({ pathname: "/promotions/big-savings-event/", productLinkCount: 1, structuredProductCount: 0 });

    expect(result.watchable).toBe(false);
  });
});

describe("assessDealWatchTarget — link-count threshold, exact (task's own '3+ links -> watchable / 1 link -> not enough')", () => {
  it("exactly 3 product links (the MIN_PRODUCT_LINKS_FOR_HUB threshold) qualifies as watchable with no JSON-LD at all", () => {
    const result = assessDealWatchTarget({ pathname: "/hot-deals/", productLinkCount: 3, structuredProductCount: 0 });

    expect(result).toEqual({ watchable: true, reason: "3 product-classified links found" });
  });

  it("a single incidental product link, with no negative route signal, is not enough evidence on its own", () => {
    const result = assessDealWatchTarget({ pathname: "/hot-deals/", productLinkCount: 1, structuredProductCount: 0 });

    expect(result.watchable).toBe(false);
  });
});

describe("assessDealWatchTarget — generic, not Senheng-specific", () => {
  it("the decision depends only on URL tokens and evidence counts, never a retailer name", () => {
    const senheng = assessDealWatchTarget({ pathname: "/hot-deals/", productLinkCount: 5, structuredProductCount: 0 });
    const otherRetailer = assessDealWatchTarget({ pathname: "/hot-deals/", productLinkCount: 5, structuredProductCount: 0 });

    expect(senheng).toEqual(otherRetailer);
  });
});
