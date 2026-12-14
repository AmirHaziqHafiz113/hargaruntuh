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

describe("adminNavGroups — Admin IA cleanup grouping (section 5A, letter P)", () => {
  it("P: groups are exactly Overview / Catalog / Acquisition / Monitoring / Growth, in that order", () => {
    expect(adminNavGroups.map((group) => group.label)).toEqual([
      "Overview",
      "Catalog",
      "Acquisition",
      "Monitoring",
      "Growth",
    ]);
  });

  it("P: Overview contains only Dashboard", () => {
    const overview = adminNavGroups.find((group) => group.label === "Overview")!;

    expect(overview.items.map((item) => item.label)).toEqual(["Dashboard"]);
  });

  it("P: Catalog contains Deals, Products, Listings (plus the still-disabled Merchants)", () => {
    const catalog = adminNavGroups.find((group) => group.label === "Catalog")!;

    expect(catalog.items.map((item) => item.label)).toEqual(["Deals", "Products", "Listings", "Merchants"]);
  });

  it("P: Acquisition contains Sources, Shopee Intake, Imports", () => {
    const acquisition = adminNavGroups.find((group) => group.label === "Acquisition")!;

    expect(acquisition.items.map((item) => item.label)).toEqual(["Sources", "Shopee Intake", "Imports"]);
  });

  it("P: Monitoring contains Operations, Retailers, Watch Diagnostic, Price Intelligence, Smart Discovery, Product Freshness, Alerts", () => {
    const monitoring = adminNavGroups.find((group) => group.label === "Monitoring")!;

    expect(monitoring.items.map((item) => item.label)).toEqual(["Operations", "Retailers", "Watch Diagnostic", "Price Intelligence", "Smart Discovery", "Product Freshness", "Alerts"]);
  });

  it("P: Growth contains Analytics, Marketing Desk, Performance, Social (plus the still-disabled Clicks)", () => {
    const growth = adminNavGroups.find((group) => group.label === "Growth")!;

    expect(growth.items.map((item) => item.label)).toEqual(["Analytics", "Marketing Desk", "Performance", "Social", "Clicks"]);
  });

  it("P: Merchants is never promoted — stays disabled, exactly as before this task", () => {
    const merchants = adminNav.find((item) => item.label === "Merchants")!;

    expect(merchants.enabled).toBe(false);
  });

  it("P: no route/href changed since the IA cleanup reorganization, other than Admin Product Freshness & Cost Monitoring's own new nav entry", () => {
    const hrefs = new Set(adminNav.map((item) => item.href));

    expect(hrefs).toEqual(
      new Set([
        "/admin",
        "/admin/deals",
        "/admin/products",
        "/admin/listings",
        "/admin/merchants",
        "/admin/sources",
        "/admin/sources/shopee",
        "/admin/imports",
        "/admin/operations",
        "/admin/retailers",
        "/admin/watcher/diagnostic",
        "/admin/monitoring/freshness",
        "/admin/discovery",
        "/admin/intelligence",
        "/admin/alerts",
        "/admin/analytics",
        "/admin/marketing",
        "/admin/performance",
        "/admin/social",
        "/admin/clicks",
      ])
    );
  });
});
