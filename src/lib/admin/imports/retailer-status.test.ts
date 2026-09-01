import { describe, expect, it } from "vitest";

import { deriveRetailerDisplayStatus } from "./retailer-status";

describe("deriveRetailerDisplayStatus (Step 0 Part 18)", () => {
  it("active + >=1 watch target -> watching", () => {
    expect(deriveRetailerDisplayStatus({ isActive: true, dealPageCount: 3 })).toBe("watching");
    expect(deriveRetailerDisplayStatus({ isActive: true, dealPageCount: 1 })).toBe("watching");
  });

  it("active + 0 watch targets -> no_deal_pages", () => {
    expect(deriveRetailerDisplayStatus({ isActive: true, dealPageCount: 0 })).toBe("no_deal_pages");
  });

  it("inactive -> paused (Archived), regardless of watch target count", () => {
    expect(deriveRetailerDisplayStatus({ isActive: false, dealPageCount: 0 })).toBe("paused");
    expect(deriveRetailerDisplayStatus({ isActive: false, dealPageCount: 5 })).toBe("paused");
  });
});
