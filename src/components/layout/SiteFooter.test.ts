import { describe, expect, it } from "vitest";

import { buildFooterGroups } from "./SiteFooter";
import { en } from "@/i18n/messages/en";
import { ms } from "@/i18n/messages/ms";
import { zhCN } from "@/i18n/messages/zh-CN";

/**
 * Every route a footer link can point to today. A homepage "/#section"
 * fragment resolves on "/" (see buildFooterGroups' own doc) — this list is
 * the source of truth this test checks every href against, so a future
 * dead link fails here instead of shipping.
 */
const IMPLEMENTED_INTERNAL_ROUTES = new Set([
  "/",
  "/#trending",
  "/#price-drops",
  "/#latest-deals",
  "/#categories",
  "/#how-it-works",
  "/about",
  "/contact",
  "/terms",
  "/privacy",
  "/affiliate-disclosure",
]);

describe.each([
  ["en", en],
  ["ms", ms],
  ["zh-CN", zhCN],
])("buildFooterGroups (%s)", (_locale, dictionary) => {
  const groups = buildFooterGroups(dictionary);
  const links = groups.flatMap((group) => group.items);

  it("has at least one link", () => {
    expect(links.length).toBeGreaterThan(0);
  });

  it("spec 8: never emits a bare '#' placeholder href", () => {
    for (const link of links) {
      expect(link.href).not.toBe("#");
    }
  });

  it("spec 7: every internal href resolves to a known-implemented route", () => {
    for (const link of links) {
      if (link.href.startsWith("/")) {
        expect(IMPLEMENTED_INTERNAL_ROUTES.has(link.href)).toBe(true);
      }
    }
  });

  it("never links to an admin route", () => {
    for (const link of links) {
      expect(link.href.startsWith("/admin")).toBe(false);
    }
  });
});
