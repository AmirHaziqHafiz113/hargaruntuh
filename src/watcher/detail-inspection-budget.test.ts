import { describe, expect, it } from "vitest";

import { createDetailInspectionBudget, MAX_PRODUCT_DETAIL_INSPECTIONS_PER_TICK } from "./detail-inspection-budget";

describe("createDetailInspectionBudget", () => {
  it("defaults to MAX_PRODUCT_DETAIL_INSPECTIONS_PER_TICK with nothing spent", () => {
    const budget = createDetailInspectionBudget();

    expect(budget.used).toBe(0);
    expect(budget.remaining).toBe(MAX_PRODUCT_DETAIL_INSPECTIONS_PER_TICK);
    expect(budget.canInspect()).toBe(true);
  });

  it("canInspect flips to false once the budget is fully spent", () => {
    const budget = createDetailInspectionBudget(2);

    budget.recordInspection();
    expect(budget.canInspect()).toBe(true);
    budget.recordInspection();
    expect(budget.canInspect()).toBe(false);
    expect(budget.used).toBe(2);
    expect(budget.remaining).toBe(0);
  });

  it("remaining never goes negative", () => {
    const budget = createDetailInspectionBudget(1);

    budget.recordInspection();
    budget.recordInspection();
    budget.recordInspection();

    expect(budget.remaining).toBe(0);
    expect(budget.canInspect()).toBe(false);
  });

  it("CPU-limit hardening: the default is well below the former unbounded worst case (up to 39 per tick: 3 targets x (10 delta + 3 periodic))", () => {
    expect(MAX_PRODUCT_DETAIL_INSPECTIONS_PER_TICK).toBeLessThan(39);
    expect(MAX_PRODUCT_DETAIL_INSPECTIONS_PER_TICK).toBeGreaterThanOrEqual(4);
  });
});
