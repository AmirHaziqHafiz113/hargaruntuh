import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { advanceAfterLoadFailure, haveSrcsChanged, nextImageLoadAttempt } from "./DealImage";

describe("nextImageLoadAttempt — exactly ONE retry per candidate (cleanup task section 3)", () => {
  it("B: retries after the first failed attempt", () => {
    expect(nextImageLoadAttempt(1)).toEqual({ retry: true });
  });

  it("C: does NOT retry a second time — the candidate is exhausted after its one retry fails", () => {
    expect(nextImageLoadAttempt(2)).toEqual({ retry: false });
  });

  it("I: never retries indefinitely for a genuinely broken URL", () => {
    expect(nextImageLoadAttempt(3)).toEqual({ retry: false });
    expect(nextImageLoadAttempt(100)).toEqual({ retry: false });
  });
});

describe("advanceAfterLoadFailure — the full candidate-list walking policy", () => {
  it("B: retries the SAME candidate exactly once on its first failure (transient-failure path)", () => {
    const afterFirstFailure = advanceAfterLoadFailure({ candidateIndex: 0, attempt: 1 }, 2);

    expect(afterFirstFailure).toEqual({ candidateIndex: 0, attempt: 2, exhausted: false, isRetry: true });
  });

  it("C: a SECOND failure on the same candidate (the one retry also failed) advances to the next candidate", () => {
    const result = advanceAfterLoadFailure({ candidateIndex: 0, attempt: 2 }, 2);

    expect(result).toEqual({ candidateIndex: 1, attempt: 1, exhausted: false, isRetry: false });
  });

  it("advances to a THIRD candidate when the first two are both permanently exhausted", () => {
    const result = advanceAfterLoadFailure({ candidateIndex: 1, attempt: 2 }, 3);

    expect(result).toEqual({ candidateIndex: 2, attempt: 1, exhausted: false, isRetry: false });
  });

  it("D: reports exhausted once the LAST candidate's one retry is also exhausted — this is the ONLY path to the placeholder", () => {
    const result = advanceAfterLoadFailure({ candidateIndex: 2, attempt: 2 }, 3);

    expect(result).toEqual({ candidateIndex: 2, attempt: 2, exhausted: true, isRetry: false });
  });

  it("D: reports exhausted immediately for a single-candidate list once its one retry runs out", () => {
    const result = advanceAfterLoadFailure({ candidateIndex: 0, attempt: 2 }, 1);

    expect(result.exhausted).toBe(true);
  });

  it("I: never produces more than candidateCount * 2 transitions before exhausting (bounded, no infinite loop)", () => {
    const candidateCount = 3;
    let state = { candidateIndex: 0, attempt: 1 };
    let transitions = 0;
    let exhausted = false;

    while (!exhausted && transitions < 100) {
      const result = advanceAfterLoadFailure(state, candidateCount);

      transitions += 1;
      exhausted = result.exhausted;
      state = { candidateIndex: result.candidateIndex, attempt: result.attempt };
    }

    expect(exhausted).toBe(true);
    expect(transitions).toBeLessThanOrEqual(candidateCount * 2);
  });
});

describe("haveSrcsChanged — the production bug fix: reset when the candidate list genuinely changes (task section 2, letter F)", () => {
  it("false for the identical list, even as a NEW array reference (a parent re-render must never look like a product change)", () => {
    const original = ["https://cdn.example.my/a.jpg", "https://cdn.example.my/b.jpg"];
    const rerenderedCopy = ["https://cdn.example.my/a.jpg", "https://cdn.example.my/b.jpg"];

    expect(original).not.toBe(rerenderedCopy);
    expect(haveSrcsChanged(original, rerenderedCopy)).toBe(false);
  });

  it("false for the exact same array reference", () => {
    const srcs = ["https://cdn.example.my/a.jpg"];

    expect(haveSrcsChanged(srcs, srcs)).toBe(false);
  });

  it("F: true when navigating to a different product with entirely different URLs — this is what triggers the reset", () => {
    const productA = ["https://cdn.example.my/product-a.jpg"];
    const productB = ["https://cdn.example.my/product-b.jpg"];

    expect(haveSrcsChanged(productA, productB)).toBe(true);
  });

  it("true when the list shrinks (a candidate that used to exist is gone)", () => {
    expect(haveSrcsChanged(["a", "b"], ["a"])).toBe(true);
  });

  it("true when the list grows (a new candidate was added)", () => {
    expect(haveSrcsChanged(["a"], ["a", "b"])).toBe(true);
  });

  it("true when the SAME URLs appear in a different order", () => {
    expect(haveSrcsChanged(["a", "b"], ["b", "a"])).toBe(true);
  });

  it("false for two empty lists", () => {
    expect(haveSrcsChanged([], [])).toBe(false);
  });
});

describe("DealImage source — structural guarantees not exercisable without React rendering (this repo's test suite is Node-only, see vitest.config.mts)", () => {
  function readSource(): string {
    return readFileSync(join(__dirname, "DealImage.tsx"), "utf8");
  }

  it("E: the placeholder (returning null) is reachable ONLY via status === \"failed\" or a permanently out-of-range candidate — never merely \"loading\"", () => {
    const source = readSource();
    const returnNullGuard = source.match(/if\s*\(([^)]*)\)\s*\{\s*return null;\s*\}/);

    expect(returnNullGuard).not.toBeNull();
    expect(returnNullGuard?.[1]).not.toMatch(/loading/);
    expect(returnNullGuard?.[1]).toMatch(/status === "failed"/);
  });

  it("E: a distinct loading skeleton renders while status is \"loading\" — the loading state is visually distinguishable from the genuine-failure placeholder", () => {
    const source = readSource();

    expect(source).toMatch(/status === "loading"[\s\S]{0,120}animate-pulse/);
  });

  it("sends no Referer header to third-party retailer CDNs (safe browser-native hotlink mitigation, not a spoofed header)", () => {
    const source = readSource();

    expect(source).toMatch(/referrerPolicy="no-referrer"/);
  });

  it("A/F: DealImage resets to candidate 0 / attempt 1 / \"loading\" whenever haveSrcsChanged reports a change", () => {
    const source = readSource();
    const resetBlock = source.slice(source.indexOf("if (haveSrcsChanged"), source.indexOf("if (haveSrcsChanged") + 300);

    expect(resetBlock).toMatch(/candidateIndex:\s*0/);
    expect(resetBlock).toMatch(/attempt:\s*1/);
    expect(resetBlock).toMatch(/setStatus\("loading"\)/);
  });
});

describe("J: every public product/deal card surface renders images through the shared DealImage component (task section 7 — no duplicated retry logic)", () => {
  const SRC_ROOT = join(__dirname, "..", "..");

  const CARD_FILES = [
    join(SRC_ROOT, "components", "ui", "DealCard.tsx"),
    join(SRC_ROOT, "components", "products", "ProductSearchCard.tsx"),
    join(SRC_ROOT, "app", "(public)", "products", "[slug]", "page.tsx"),
  ];

  it.each(CARD_FILES)("%s imports and renders DealImage, not a plain <img> or next/image for product photos", (file) => {
    const source = readFileSync(file, "utf8");

    expect(source).toMatch(/import\s*\{\s*DealImage\s*\}\s*from\s*"@\/components\/ui\/DealImage"/);
    expect(source).toMatch(/<DealImage\b/);
  });
});
