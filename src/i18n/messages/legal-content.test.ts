import { describe, expect, it } from "vitest";

import { en } from "./en";
import { ms } from "./ms";
import { zhCN } from "./zh-CN";

/**
 * P: legal pages contain substantive required sections.
 * R: legal pages have localized EN/MS/ZH content, not a thin stub.
 * S: legal page metadata (pageTitle/metaDescription) exists.
 */
const LOCALES = [
  ["en", en],
  ["ms", ms],
  ["zh-CN", zhCN],
] as const;

describe.each(LOCALES)("legal pages (%s)", (_locale, dictionary) => {
  it("S: terms/privacy/affiliateDisclosure each have a non-empty pageTitle and metaDescription", () => {
    for (const page of [dictionary.terms, dictionary.privacy, dictionary.affiliateDisclosure]) {
      expect(page.pageTitle.length).toBeGreaterThan(0);
      expect(page.metaDescription.length).toBeGreaterThan(0);
    }
  });

  it("P: terms covers at least 29 substantive numbered sections", () => {
    expect(dictionary.terms.sections.length).toBeGreaterThanOrEqual(29);
    for (const section of dictionary.terms.sections) {
      expect(section.heading.length).toBeGreaterThan(0);
      expect(section.body.length).toBeGreaterThan(20);
    }
  });

  it("P: privacy covers at least 23 substantive numbered sections", () => {
    expect(dictionary.privacy.sections.length).toBeGreaterThanOrEqual(23);
    for (const section of dictionary.privacy.sections) {
      expect(section.heading.length).toBeGreaterThan(0);
      expect(section.body.length).toBeGreaterThan(20);
    }
  });

  it("P: affiliate disclosure covers at least 8 substantive sections", () => {
    expect(dictionary.affiliateDisclosure.sections.length).toBeGreaterThanOrEqual(8);
    for (const section of dictionary.affiliateDisclosure.sections) {
      expect(section.heading.length).toBeGreaterThan(0);
      expect(section.body.length).toBeGreaterThan(20);
    }
  });
});

describe("legal pages — no fabricated absolutes (Q)", () => {
  const forbiddenPhrases = [
    "we never collect",
    "is 100% secure",
    "guarantee your data",
    "certified by",
    "registered company number",
  ];

  it("Q: en privacy policy avoids unverifiable absolute claims and explicitly disclaims perfect security", () => {
    const text = en.privacy.sections.map((s) => s.body).join(" ").toLowerCase();
    for (const phrase of forbiddenPhrases) {
      expect(text).not.toContain(phrase);
    }
    expect(text).toContain("no online service can be guaranteed to be 100% secure");
  });
});

describe("legal pages — parity across locales (R)", () => {
  it("R: ms and zh-CN terms/privacy/affiliateDisclosure are not dramatically less complete than en", () => {
    for (const key of ["terms", "privacy", "affiliateDisclosure"] as const) {
      const enCount = en[key].sections.length;
      const msCount = ms[key].sections.length;
      const zhCount = zhCN[key].sections.length;

      expect(msCount).toBeGreaterThanOrEqual(enCount);
      expect(zhCount).toBeGreaterThanOrEqual(enCount);
    }
  });
});
