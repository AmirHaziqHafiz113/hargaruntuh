import { describe, expect, it } from "vitest";

import { deriveRetailerDisplayStatus } from "./retailer-status";

describe("deriveRetailerDisplayStatus (Step 0 Part 18; broadened for generic Website Retailer discovery, Part A section 7)", () => {
  it("active + >=1 watch target -> watching, regardless of discovery activity", () => {
    expect(deriveRetailerDisplayStatus({ isActive: true, watchTargetCount: 3, hasDiscoveryActivity: true })).toBe("watching");
    expect(deriveRetailerDisplayStatus({ isActive: true, watchTargetCount: 1, hasDiscoveryActivity: false })).toBe("watching");
  });

  it("L: watching represents ANY supported discovery tier — watchTargetCount already sums sale + category + product counts, so a Tier 2/3-only retailer is Watching too, not just a Tier 1 (deal hub) one", () => {
    // watchTargetCount=1 here could be a lone category page or a lone
    // product page (the caller sums all three tiers before this function
    // ever sees a number) — the function itself never distinguishes.
    expect(deriveRetailerDisplayStatus({ isActive: true, watchTargetCount: 1, hasDiscoveryActivity: true })).toBe("watching");
  });

  it("active + 0 watch targets + never scanned -> no_deal_pages", () => {
    expect(deriveRetailerDisplayStatus({ isActive: true, watchTargetCount: 0, hasDiscoveryActivity: false })).toBe("no_deal_pages");
  });

  it("K/D: active + 0 watch targets + a scan HAS run -> needs_attention (a genuine 'found nothing usable' outcome, never silent)", () => {
    expect(deriveRetailerDisplayStatus({ isActive: true, watchTargetCount: 0, hasDiscoveryActivity: true })).toBe("needs_attention");
  });

  it("inactive -> paused (Archived), regardless of watch target count or discovery activity", () => {
    expect(deriveRetailerDisplayStatus({ isActive: false, watchTargetCount: 0, hasDiscoveryActivity: false })).toBe("paused");
    expect(deriveRetailerDisplayStatus({ isActive: false, watchTargetCount: 5, hasDiscoveryActivity: true })).toBe("paused");
  });
});
