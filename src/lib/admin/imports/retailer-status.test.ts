import { describe, expect, it } from "vitest";

import { deriveRetailerDisplayStatus } from "./retailer-status";

describe("deriveRetailerDisplayStatus (Step 0 Part 18)", () => {
  it("active + >=1 watch target -> watching, regardless of discovery activity", () => {
    expect(deriveRetailerDisplayStatus({ isActive: true, dealPageCount: 3, hasDiscoveryActivity: true })).toBe("watching");
    expect(deriveRetailerDisplayStatus({ isActive: true, dealPageCount: 1, hasDiscoveryActivity: false })).toBe("watching");
  });

  it("active + 0 watch targets + never scanned -> no_deal_pages", () => {
    expect(deriveRetailerDisplayStatus({ isActive: true, dealPageCount: 0, hasDiscoveryActivity: false })).toBe("no_deal_pages");
  });

  it("D: active + 0 watch targets + a scan HAS run -> needs_attention (a genuine 'found nothing usable' outcome, never silent)", () => {
    expect(deriveRetailerDisplayStatus({ isActive: true, dealPageCount: 0, hasDiscoveryActivity: true })).toBe("needs_attention");
  });

  it("inactive -> paused (Archived), regardless of watch target count or discovery activity", () => {
    expect(deriveRetailerDisplayStatus({ isActive: false, dealPageCount: 0, hasDiscoveryActivity: false })).toBe("paused");
    expect(deriveRetailerDisplayStatus({ isActive: false, dealPageCount: 5, hasDiscoveryActivity: true })).toBe("paused");
  });
});
