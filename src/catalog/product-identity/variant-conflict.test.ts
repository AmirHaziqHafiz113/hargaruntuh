import { describe, expect, it } from "vitest";

import { normalizeProductIdentity } from "./tokens";
import { detectVariantConflict } from "./variant-conflict";

describe("detectVariantConflict", () => {
  it("F: 55-inch vs 65-inch is a conflict", () => {
    const a = normalizeProductIdentity('Samsung 55" QLED TV Model-X');
    const b = normalizeProductIdentity('Samsung 65" QLED TV Model-X');

    expect(detectVariantConflict(a, b).conflict).toBe(true);
  });

  it("G: 128GB vs 256GB is a conflict", () => {
    const a = normalizeProductIdentity("Apple iPhone 17 128GB Black");
    const b = normalizeProductIdentity("Apple iPhone 17 256GB Black");

    expect(detectVariantConflict(a, b).conflict).toBe(true);
    expect(detectVariantConflict(a, b).reasons[0]).toContain("gb");
  });

  it("H: 1-pack vs 2-pack is a conflict", () => {
    const a = normalizeProductIdentity("Anker Cable 1-pack");
    const b = normalizeProductIdentity("Anker Cable 2-pack");

    expect(detectVariantConflict(a, b).conflict).toBe(true);
  });

  it("I: 1.0HP vs 1.5HP is a conflict", () => {
    const a = normalizeProductIdentity("Daikin Aircond 1.0HP Inverter");
    const b = normalizeProductIdentity("Daikin Aircond 1.5HP Inverter");

    expect(detectVariantConflict(a, b).conflict).toBe(true);
  });

  it("a different generation is a conflict", () => {
    const a = normalizeProductIdentity("Apple iPad Gen 9");
    const b = normalizeProductIdentity("Apple iPad Gen 10");

    expect(detectVariantConflict(a, b).conflict).toBe(true);
  });

  it("does not conflict when a spec is mentioned on only one side (absence is not evidence)", () => {
    const a = normalizeProductIdentity("Samsung Model-X 55 inch");
    const b = normalizeProductIdentity("Samsung Model-X");

    expect(detectVariantConflict(a, b).conflict).toBe(false);
  });

  it("E: same model, differently-worded titles never conflict", () => {
    const a = normalizeProductIdentity("HAIER 20KG Top Load Washer HWM200-316S6");
    const b = normalizeProductIdentity("Haier 20kg Top Load Washer HWM200-316S6");

    expect(detectVariantConflict(a, b).conflict).toBe(false);
  });
});
