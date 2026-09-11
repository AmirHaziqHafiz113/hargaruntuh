import { describe, expect, it } from "vitest";

import { modelTokenOverlap, normalizeProductIdentity } from "./tokens";

describe("normalizeProductIdentity", () => {
  it("E: normalizes casing/punctuation so differently-worded titles for the same model agree", () => {
    const a = normalizeProductIdentity("HAIER 20KG Top Load Washer HWM200-316S6");
    const b = normalizeProductIdentity("Haier 20kg Top Load Washer HWM200-316S6");

    expect(a.brand).toBe("haier");
    expect(a.normalizedModel).toBe(b.normalizedModel);
  });

  it("strips marketing noise words before model comparison", () => {
    const a = normalizeProductIdentity("Samsung QA55Q70D Original Malaysia Warranty Ready Stock");
    const b = normalizeProductIdentity("Samsung Electronics 55-inch Q70D Smart TV QA55Q70D");

    expect(a.brand).toBe("samsung");
    expect(a.modelTokens).not.toContain("original");
    expect(a.modelTokens).not.toContain("malaysia");
    expect(a.modelTokens).toContain("qa55q70d");
    expect(b.modelTokens).toContain("qa55q70d");
  });

  it("F/G: extracts unit-anchored variant tokens (size, storage)", () => {
    const a = normalizeProductIdentity('Samsung 55" QLED TV Model-X');
    const b = normalizeProductIdentity("Samsung 65 inch QLED TV Model-X");

    expect(a.variantTokens).toContainEqual({ unit: "inch", value: 55 });
    expect(b.variantTokens).toContainEqual({ unit: "inch", value: 65 });
  });

  it("H: extracts pack quantity", () => {
    const single = normalizeProductIdentity("Anker Cable 1-pack");
    const twoPack = normalizeProductIdentity("Anker Cable 2-pack");

    expect(single.packQuantity).toBe(1);
    expect(twoPack.packQuantity).toBe(2);
  });

  it("I: extracts horsepower variant tokens", () => {
    const a = normalizeProductIdentity("Daikin Aircond 1.0HP Inverter");
    const b = normalizeProductIdentity("Daikin Aircond 1.5HP Inverter");

    expect(a.variantTokens).toContainEqual({ unit: "hp", value: 1 });
    expect(b.variantTokens).toContainEqual({ unit: "hp", value: 1.5 });
  });

  it("empty title never throws", () => {
    expect(normalizeProductIdentity("")).toMatchObject({ brand: null, modelTokens: [], normalizedModel: "" });
  });
});

describe("modelTokenOverlap", () => {
  it("is 1 for identical token sets", () => {
    const a = normalizeProductIdentity("Razer Barracuda X");
    const b = normalizeProductIdentity("Razer Barracuda X");

    expect(modelTokenOverlap(a, b)).toBe(1);
  });

  it("is 0 when either side has no model tokens", () => {
    const a = normalizeProductIdentity("");
    const b = normalizeProductIdentity("Razer Barracuda X");

    expect(modelTokenOverlap(a, b)).toBe(0);
  });

  it("J: generic titles with no shared tokens score low, never a confident merge signal on their own", () => {
    const a = normalizeProductIdentity("Wireless Earbuds");
    const b = normalizeProductIdentity("Bluetooth Headphones");

    expect(modelTokenOverlap(a, b)).toBeLessThan(0.34);
  });
});
