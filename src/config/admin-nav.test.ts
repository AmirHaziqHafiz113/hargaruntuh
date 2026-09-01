import { describe, expect, it } from "vitest";

import { adminNav, adminNavGroups, isAdminNavItemActive } from "./admin-nav";

const DASHBOARD = adminNav.find((item) => item.href === "/admin")!;
const SOCIAL = adminNav.find((item) => item.href === "/admin/social")!;
const IMPORTS = adminNav.find((item) => item.href === "/admin/imports")!;

describe("isAdminNavItemActive — dashboard", () => {
  it("matches only the exact /admin path", () => {
    expect(isAdminNavItemActive(DASHBOARD, "/admin")).toBe(true);
  });

  it("does not match a deeper path (would otherwise always be 'active')", () => {
    expect(isAdminNavItemActive(DASHBOARD, "/admin/social")).toBe(false);
    expect(isAdminNavItemActive(DASHBOARD, "/admin/deals")).toBe(false);
  });
});

describe("isAdminNavItemActive — other sections", () => {
  it("matches its own exact path", () => {
    expect(isAdminNavItemActive(SOCIAL, "/admin/social")).toBe(true);
  });

  it("matches a deeper path under it", () => {
    expect(isAdminNavItemActive(IMPORTS, "/admin/imports/abc123")).toBe(true);
    expect(isAdminNavItemActive(IMPORTS, "/admin/imports/feed-preview")).toBe(true);
  });

  it("does not match a sibling section", () => {
    expect(isAdminNavItemActive(SOCIAL, "/admin/alerts")).toBe(false);
  });

  it("does not match a path that merely starts with the same characters but isn't a sub-path", () => {
    // /admin/imports vs /admin/importsomethingelse — must not match on a bare string prefix.
    const fakeItem = { ...IMPORTS, href: "/admin/imports" };

    expect(isAdminNavItemActive(fakeItem, "/admin/importsomethingelse")).toBe(false);
  });
});

describe("adminNavGroups / adminNav — structure", () => {
  it("flattens to the same items adminNavGroups declares, in order", () => {
    const flattenedFromGroups = adminNavGroups.flatMap((group) => group.items);

    expect(adminNav).toEqual(flattenedFromGroups);
  });

  it("every enabled item has a non-empty label, href, and icon", () => {
    for (const item of adminNav) {
      expect(item.label.length).toBeGreaterThan(0);
      expect(item.href.startsWith("/admin")).toBe(true);
      expect(item.icon).toBeDefined();
    }
  });
});
