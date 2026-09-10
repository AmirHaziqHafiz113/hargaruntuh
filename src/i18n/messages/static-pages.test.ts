import { describe, expect, it } from "vitest";

import { en } from "./en";
import { ms } from "./ms";
import { zhCN } from "./zh-CN";
import type { StaticContentPageCopy } from "./types";

const STATIC_PAGE_KEYS = ["about", "contact", "terms", "privacy", "affiliateDisclosure", "howItWorksPage"] as const;

const LOCALES = [
  ["en", en],
  ["ms", ms],
  ["zh-CN", zhCN],
] as const;

describe.each(LOCALES)("static content pages (%s)", (_locale, dictionary) => {
  it.each(STATIC_PAGE_KEYS)("spec 9: %s has non-empty title, metaDescription, intro and at least one section", (key) => {
    const page: StaticContentPageCopy = dictionary[key];

    expect(page.pageTitle.trim().length).toBeGreaterThan(0);
    expect(page.metaDescription.trim().length).toBeGreaterThan(0);
    expect(page.intro.trim().length).toBeGreaterThan(0);
    expect(page.sections.length).toBeGreaterThan(0);

    for (const section of page.sections) {
      expect(section.heading.trim().length).toBeGreaterThan(0);
      expect(section.body.trim().length).toBeGreaterThan(0);
    }
  });

  it.each(STATIC_PAGE_KEYS)("no lorem-ipsum placeholder text in %s", (key) => {
    const page: StaticContentPageCopy = dictionary[key];
    const allText = [page.pageTitle, page.metaDescription, page.intro, ...page.sections.flatMap((s) => [s.heading, s.body])].join(" ");

    expect(allText.toLowerCase()).not.toMatch(/lorem ipsum/);
  });
});
