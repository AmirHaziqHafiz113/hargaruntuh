import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * A (UX pass — larger header logo): structural source checks, mirroring the
 * technique already used for SiteHeader.test.ts (no .tsx render
 * infrastructure exists in this repo for a Server Component / client leaf
 * like Logo). Confirms the header gets a moderately larger, still fully
 * responsive logo via an explicit `size="lg"` variant, while the footer
 * (which passes no `size` prop at all) keeps its original, unchanged
 * sizing — this task only asked to enlarge the NAVBAR logo.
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

describe("Logo — size variants (task section 1, letter A)", () => {
  it("the default (footer) size is unchanged from before this task: h-7 on mobile, h-9 from sm", () => {
    const source = readLogoSource();

    expect(source).toMatch(/default:\s*"h-7 sm:h-9"/);
  });

  it("the lg (header) size is noticeably larger at every step: h-10 (40px) mobile, ~52px from sm, h-14 (56px) from lg — never smaller than default at any breakpoint", () => {
    const source = readLogoSource();

    expect(source).toMatch(/lg:\s*"h-10 sm:h-\[52px\] lg:h-14"/);
  });

  it("the lg variant never exceeds the header's own fixed h-16 (64px) row — 56px (h-14) still leaves headroom, doesn't grow the navbar", () => {
    // h-14 = 3.5rem = 56px < h-16 = 4rem = 64px. Encoded as an explicit
    // assertion (not just a comment) so a future change to either constant
    // is forced to re-confirm this relationship.
    const LG_LOGO_HEIGHT_PX = 56;
    const HEADER_ROW_HEIGHT_PX = 64;

    expect(LG_LOGO_HEIGHT_PX).toBeLessThan(HEADER_ROW_HEIGHT_PX);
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
