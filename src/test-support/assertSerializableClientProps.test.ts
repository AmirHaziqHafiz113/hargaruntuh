import { describe, expect, it } from "vitest";

import { assertSerializableClientProps } from "./assertSerializableClientProps";

describe("assertSerializableClientProps", () => {
  it("accepts strings, numbers, booleans, null, undefined", () => {
    expect(() =>
      assertSerializableClientProps({ a: "x", b: 1, c: true, d: null, e: undefined })
    ).not.toThrow();
  });

  it("accepts nested arrays/plain objects of primitives", () => {
    expect(() =>
      assertSerializableClientProps({
        deals: [{ title: "Widget", price: 10, tags: ["a", "b"] }, { title: "Gadget", price: 20, tags: [] }],
      })
    ).not.toThrow();
  });

  it("rejects a top-level function", () => {
    expect(() => assertSerializableClientProps(() => "x")).toThrow(/function/);
  });

  it("rejects a function nested one level deep, with the exact path in the message", () => {
    expect(() => assertSerializableClientProps({ dealCount: (n: number) => `${n} deals` })).toThrow(/root\.dealCount/);
  });

  it("rejects a function nested inside an array of objects (mirrors a whole Dictionary section being passed)", () => {
    expect(() =>
      assertSerializableClientProps({ home: { heroBadge: "New", dealCount: (n: number) => `${n} deals` } })
    ).toThrow(/root\.home\.dealCount/);
  });

  it("rejects a symbol", () => {
    expect(() => assertSerializableClientProps({ id: Symbol("x") })).toThrow(/symbol/);
  });

  it("rejects a bigint", () => {
    expect(() => assertSerializableClientProps({ big: BigInt(10) })).toThrow(/bigint/);
  });

  it("passes on a realistic safe props shape (deals + resolved label strings)", () => {
    const props = {
      deals: [{ dealId: "d1", title: "Widget", currentPrice: 10, referencePrice: 20, imageUrls: ["https://x/y.jpg"] }],
      heading: "Trending Now",
      previousLabel: "Previous deal",
      nextLabel: "Next deal",
      slideLabels: ["Go to deal 1"],
    };

    expect(() => assertSerializableClientProps(props)).not.toThrow();
  });
});
