import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * SiteHeader.tsx is a Server Component with no dedicated component-render
 * test infrastructure in this repo (no .tsx tests exist anywhere) — these
 * structural source checks mirror the same technique already used for
 * other non-renderable-in-isolation files (migration SQL content checks).
 */
function readSiteHeaderSource(): string {
  return readFileSync(join(__dirname, "SiteHeader.tsx"), "utf8");
}

function readLanguageSwitcherSource(): string {
  return readFileSync(join(__dirname, "LanguageSwitcher.tsx"), "utf8");
}

describe("SiteHeader (cleanup task)", () => {
  it("C: 'How It Works' links to /how-it-works, never a homepage anchor", () => {
    const source = readSiteHeaderSource();

    expect(source).toMatch(/dictionary\.nav\.howItWorks,\s*href:\s*"\/how-it-works"/);
    expect(source).not.toMatch(/#how-it-works/);
  });

  it("D: Trending is absent from the navbar — no /#trending or /deals?sort=trending reference", () => {
    const source = readSiteHeaderSource();

    expect(source).not.toMatch(/#trending/);
    expect(source).not.toMatch(/nav\.trending/);
  });

  it("E: the language selector is hidden (commented out), not deleted — LanguageSwitcher itself remains a real, importable component", () => {
    const source = readSiteHeaderSource();

    // Actually rendered nowhere...
    expect(source).not.toMatch(/^\s*<LanguageSwitcher\s*\/>/m);
    // ...but explicitly still present as a commented-out line, with a
    // comment explaining why, not silently deleted.
    expect(source).toMatch(/\{\/\*\s*<LanguageSwitcher\s*\/>\s*\*\/\}/);
    expect(source.toLowerCase()).toMatch(/temporarily hidden/);

    // The component file itself, and the underlying i18n infrastructure,
    // must still exist and work — this test never touches get-locale-context.ts
    // or the dictionaries themselves (untouched by this task), only confirms
    // LanguageSwitcher.tsx is still a real component, not deleted.
    const switcherSource = readLanguageSwitcherSource();

    expect(switcherSource).toMatch(/export async function LanguageSwitcher/);
  });

  it("Categories renders as a dropdown (CategoriesDesktopDropdown/CategoriesMobileDisclosure), never a plain /#categories anchor link", () => {
    const source = readSiteHeaderSource();

    expect(source).toMatch(/CategoriesDesktopDropdown/);
    expect(source).toMatch(/CategoriesMobileDisclosure/);
    expect(source).not.toMatch(/#categories/);
  });
});
