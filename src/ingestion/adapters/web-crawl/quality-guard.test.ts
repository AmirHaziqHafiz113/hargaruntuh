import { describe, expect, it } from "vitest";

import { detectCollectionQualityRegression } from "./quality-guard";

describe("detectCollectionQualityRegression", () => {
  it("never flags a run below the minimum sample size, regardless of ratio", () => {
    expect(detectCollectionQualityRegression({ pagesChecked: 1, productsRecognized: 0 }).flagged).toBe(false);
    expect(detectCollectionQualityRegression({ pagesChecked: 4, productsRecognized: 0 }).flagged).toBe(false);
  });

  it("does not flag a healthy run", () => {
    const result = detectCollectionQualityRegression({ pagesChecked: 20, productsRecognized: 18 });

    expect(result.flagged).toBe(false);
    expect(result.reason).toBeNull();
  });

  it("flags a run with a large enough sample but an abnormally low confirmation ratio", () => {
    const result = detectCollectionQualityRegression({ pagesChecked: 20, productsRecognized: 1 });

    expect(result.flagged).toBe(true);
    expect(result.reason).toContain("1 of 20");
  });

  it("never flags a run with zero pages checked (nothing to evaluate)", () => {
    expect(detectCollectionQualityRegression({ pagesChecked: 0, productsRecognized: 0 }).flagged).toBe(false);
  });

  it("the reason explicitly states existing data was left untouched", () => {
    const result = detectCollectionQualityRegression({ pagesChecked: 10, productsRecognized: 0 });

    expect(result.reason).toMatch(/untouched/i);
  });
});
