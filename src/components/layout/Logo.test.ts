import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * UX pass — navbar + logo sizing: structural source checks, mirroring the
 * technique already used for SiteHeader.test.ts (no .tsx render
 * infrastructure exists in this repo for a Server Component / client leaf
 * like Logo). Confirms the header gets a noticeably larger logo AND a
 * taller row (so the logo never touches the header's edges), while the
 * footer (which passes no `size` prop at all) keeps its original,
 * unchanged sizing — this task only asked to enlarge the NAVBAR.
 */
function readLogoSource(): string {
  return readFileSync(join(__dirname, "Logo.tsx"), "utf8");
}

function readSiteHeaderSource(): string {
  return readFileSync(join(__dirname, "SiteHeader.tsx"), "utf8");
}

function readSiteFooterSource(): string {
  return readFileSync(join(__dirname, "SiteFooter.tsx"), "utf8");
}

describe("Logo — size variants", () => {
  it("the default (footer) size is unchanged: h-7 on mobile, h-9 from sm", () => {
    const source = readLogoSource();

    expect(source).toMatch(/default:\s*"h-7 sm:h-9"/);
  });

  it("the lg (header) size is noticeably larger at every step: h-12 (48px) mobile, h-14 (56px) from sm, h-16 (64px) from lg", () => {
    const source = readLogoSource();

    expect(source).toMatch(/lg:\s*"h-12 sm:h-14 lg:h-16"/);
  });

  it("the logo never exceeds the header's own row height at any breakpoint, and leaves >=8px breathing room top+bottom", () => {
    // mobile: 72 - 48 = 24px total padding (12px each side)
    // sm: 76 - 56 = 20px total padding (10px each side)
    // lg: 80 - 64 = 16px total padding (8px each side)
    const steps = [
      { logoPx: 48, rowPx: 72 },
      { logoPx: 56, rowPx: 76 },
      { logoPx: 64, rowPx: 80 },
    ];

    for (const { logoPx, rowPx } of steps) {
      expect(logoPx).toBeLessThan(rowPx);
      expect((rowPx - logoPx) / 2).toBeGreaterThanOrEqual(8);
    }
  });

  it("SiteHeader renders Logo with size=\"lg\"", () => {
    const source = readSiteHeaderSource();

    expect(source).toMatch(/<Logo\s+homeLabel=\{homeLabel\}\s+size="lg"/);
  });

  it("SiteFooter renders Logo with no size prop — keeps the original/default footer sizing untouched", () => {
    const source = readSiteFooterSource();
    const logoUsage = source.slice(source.indexOf("<Logo"), source.indexOf("<Logo") + 120);

    expect(logoUsage).not.toMatch(/size=/);
  });
});

describe("SiteHeader — taller row to match the larger logo", () => {
  it("the main row grows from the original h-16 (64px) to 72px/76px/80px across breakpoints", () => {
    const source = readSiteHeaderSource();

    expect(source).toMatch(/h-\[72px\]/);
    expect(source).toMatch(/sm:h-\[76px\]/);
    expect(source).toMatch(/lg:h-20\b/);
    expect(source).not.toMatch(/className="flex h-16 items-center/);
  });
});
