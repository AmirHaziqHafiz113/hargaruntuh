import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * HeroSection — structural guarantees not exercisable without React
 * rendering (this repo's test suite is Node-only, see vitest.config.mts).
 */
function readSource(): string {
  return readFileSync(join(__dirname, "HeroSection.tsx"), "utf8");
}

describe("HeroSection — hero Trending Deal slider (UX pass, section 2)", () => {
  it("I: falls back to the original single-column layout when there are zero eligible trending deals — never renders an empty slider/right column", () => {
    const source = readSource();

    expect(source).toMatch(/const hasSlider = trendingDeals\.length > 0;/);
    expect(source).toMatch(/\{hasSlider \? \(/);
  });

  it("never fetches its own deal data — receives the SAME already-fetched `trending` result as a prop, no second query (no await, no direct call to getTrendingDeals)", () => {
    const source = readSource();

    expect(source).not.toMatch(/getTrendingDeals\(/);
    expect(source).not.toMatch(/\bawait\s/);
  });

  it("desktop: two-column grid (hero copy left, slider right); mobile: implicit single-column stacking (no explicit base grid-cols override)", () => {
    const source = readSource();

    expect(source).toMatch(/lg:grid-cols-\[minmax\(0,1fr\)_minmax\(0,380px\)\]/);
  });

  it("G: resolves the heroSliderGoToSlideLabel FORMATTER FUNCTION server-side into a plain string array — never passes the function itself into HeroTrendingSlider", () => {
    const source = readSource();

    expect(source).toMatch(/slideLabels=\{trendingDeals\.map\(\(_, i\) => dictionary\.home\.heroSliderGoToSlideLabel\(i \+ 1\)\)\}/);
  });

  it("passes only resolved primitive strings (heading/previousLabel/nextLabel), never the whole `dictionary` object, into HeroTrendingSlider", () => {
    const source = readSource();
    const usage = source.slice(source.indexOf("<HeroTrendingSlider"), source.indexOf("<HeroTrendingSlider") + 400);

    expect(usage).not.toMatch(/dictionary=\{dictionary\}/);
    expect(usage).toMatch(/heading=\{dictionary\.home\.heroSliderHeading\}/);
    expect(usage).toMatch(/previousLabel=\{dictionary\.home\.heroSliderPreviousLabel\}/);
    expect(usage).toMatch(/nextLabel=\{dictionary\.home\.heroSliderNextLabel\}/);
  });
});
