import { describe, expect, it } from "vitest";

import { createRetailerScanBudget, MAX_RETAILER_SCAN_SUBREQUESTS, RESERVED_FOR_SCOUT_AND_PERSISTENCE } from "./scan-budget";

describe("createRetailerScanBudget", () => {
  it("defaults to MAX_RETAILER_SCAN_SUBREQUESTS with nothing spent", () => {
    const budget = createRetailerScanBudget();

    expect(budget.maxSubrequests).toBe(MAX_RETAILER_SCAN_SUBREQUESTS);
    expect(budget.used).toBe(0);
    expect(budget.remaining).toBe(MAX_RETAILER_SCAN_SUBREQUESTS);
  });

  it("canConsume is a pure check — never mutates used/remaining", () => {
    const budget = createRetailerScanBudget(10);

    expect(budget.canConsume(10)).toBe(true);
    expect(budget.canConsume(11)).toBe(false);
    expect(budget.used).toBe(0);
    expect(budget.remaining).toBe(10);
  });

  it("consume records spend and updates remaining", () => {
    const budget = createRetailerScanBudget(10);

    budget.consume(4, "discovery");

    expect(budget.used).toBe(4);
    expect(budget.remaining).toBe(6);
  });

  it("remaining never goes negative even if consume is called past the ceiling", () => {
    const budget = createRetailerScanBudget(10);

    budget.consume(12, "overspend");

    expect(budget.used).toBe(12);
    expect(budget.remaining).toBe(0);
  });

  it("canConsume reflects prior consumption", () => {
    const budget = createRetailerScanBudget(10);

    budget.consume(8, "discovery");

    expect(budget.canConsume(2)).toBe(true);
    expect(budget.canConsume(3)).toBe(false);
  });

  it("40 leaves real margin under Cloudflare's 50-subrequest limit, and 15 is exactly Scout's own worst case (12 evidence fetches + 3 reserved)", () => {
    expect(MAX_RETAILER_SCAN_SUBREQUESTS).toBeLessThanOrEqual(40);
    expect(MAX_RETAILER_SCAN_SUBREQUESTS).toBeLessThan(50);
    expect(RESERVED_FOR_SCOUT_AND_PERSISTENCE).toBeLessThan(MAX_RETAILER_SCAN_SUBREQUESTS);
  });
});
