import { describe, expect, it } from "vitest";

import { selectFairlyAcrossSources } from "./fair-source-rotation";

interface Item {
  id: string;
  sourceId: string;
}

function item(id: string, sourceId: string): Item {
  return { id, sourceId };
}

describe("selectFairlyAcrossSources — per-retailer cap + round-robin fairness (task section 3/4)", () => {
  it("G: a source with far more candidates than the cap only ever contributes up to perSourceCap", () => {
    const manyFromOneSource = Array.from({ length: 20 }, (_, i) => item(`s-${i}`, "big-source"));

    const result = selectFairlyAcrossSources(manyFromOneSource, (i) => i.sourceId, 5, 50);

    expect(result).toHaveLength(5);
    expect(result.every((i) => i.sourceId === "big-source")).toBe(true);
  });

  it("H: two sources, one with 100 candidates and one with 5 — the small source is never starved; both get a fair share within the tick limit", () => {
    const bigSource = Array.from({ length: 100 }, (_, i) => item(`big-${i}`, "big-source"));
    const smallSource = Array.from({ length: 5 }, (_, i) => item(`small-${i}`, "small-source"));
    // Due-ordered globally — the big source's candidates happen to be
    // "more due" (earlier in the array) than the small source's, exactly
    // the scenario that would otherwise let a large pool dominate a plain
    // oldest-first selection.
    const dueOrdered = [...bigSource, ...smallSource];

    const result = selectFairlyAcrossSources(dueOrdered, (i) => i.sourceId, 12, 10);

    const fromSmall = result.filter((i) => i.sourceId === "small-source");
    const fromBig = result.filter((i) => i.sourceId === "big-source");

    // Round-robin alternates sources, so with a 10-item overall limit and
    // 2 sources, each gets ~half — the small source is NOT reduced to 0
    // just because the big source has vastly more candidates queued.
    expect(fromSmall.length).toBeGreaterThan(0);
    expect(fromBig.length).toBeGreaterThan(0);
    expect(result).toHaveLength(10);
  });

  it("H: three sources with wildly different pool sizes (100, 12, 1) all get represented in a small tick", () => {
    const sourceA = Array.from({ length: 100 }, (_, i) => item(`a-${i}`, "source-a"));
    const sourceB = Array.from({ length: 12 }, (_, i) => item(`b-${i}`, "source-b"));
    const sourceC = [item("c-0", "source-c")];

    const result = selectFairlyAcrossSources([...sourceA, ...sourceB, ...sourceC], (i) => i.sourceId, 12, 3);

    const sourcesRepresented = new Set(result.map((i) => i.sourceId));

    expect(sourcesRepresented.size).toBe(3);
  });

  it("preserves due-order (oldest-first) WITHIN each source's own allotment", () => {
    const source = [item("oldest", "s1"), item("middle", "s1"), item("newest", "s1")];

    const result = selectFairlyAcrossSources(source, (i) => i.sourceId, 3, 3);

    expect(result.map((i) => i.id)).toEqual(["oldest", "middle", "newest"]);
  });

  it("never returns more than overallLimit even with many sources/candidates", () => {
    const many = Array.from({ length: 500 }, (_, i) => item(`i-${i}`, `source-${i % 50}`));

    const result = selectFairlyAcrossSources(many, (i) => i.sourceId, 12, 7);

    expect(result).toHaveLength(7);
  });

  it("returns an empty array for an empty input", () => {
    expect(selectFairlyAcrossSources([], (i: Item) => i.sourceId, 10, 10)).toEqual([]);
  });

  it("returns an empty array when overallLimit or perSourceCap is 0", () => {
    const source = [item("a", "s1")];

    expect(selectFairlyAcrossSources(source, (i) => i.sourceId, 10, 0)).toEqual([]);
    expect(selectFairlyAcrossSources(source, (i) => i.sourceId, 0, 10)).toEqual([]);
  });

  it("a single source with fewer candidates than both caps returns all of them, unaffected by fairness logic", () => {
    const source = [item("a", "s1"), item("b", "s1")];

    expect(selectFairlyAcrossSources(source, (i) => i.sourceId, 12, 10)).toEqual(source);
  });
});
