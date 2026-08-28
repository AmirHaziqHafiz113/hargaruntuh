import { describe, expect, it } from "vitest";

import { buildAdminQueryHref } from "./href";

describe("buildAdminQueryHref", () => {
  it("returns the bare basePath when there are no params", () => {
    expect(buildAdminQueryHref("/admin/analytics", {})).toBe("/admin/analytics");
  });

  it("preserves existing params", () => {
    expect(buildAdminQueryHref("/admin/analytics", { marketplace: "shopee", sort: "clicks" })).toBe(
      "/admin/analytics?marketplace=shopee&sort=clicks"
    );
  });

  it("applies an override on top of existing params", () => {
    const href = buildAdminQueryHref("/admin/analytics", { page: "1", sort: "clicks" }, { page: 2 });

    expect(href).toContain("page=2");
    expect(href).toContain("sort=clicks");
  });

  it("removes a param entirely when its override is undefined — e.g. resetting page to 1 on a filter change", () => {
    const href = buildAdminQueryHref("/admin/analytics", { page: "5", range: "7d" }, { page: undefined, range: "30d" });

    expect(href).not.toContain("page=");
    expect(href).toContain("range=30d");
  });

  it("collapses a repeated-param array to its first value", () => {
    const href = buildAdminQueryHref("/admin/analytics", { marketplace: ["shopee", "lazada"] });

    expect(href).toBe("/admin/analytics?marketplace=shopee");
  });

  it("drops empty-string values from the current params", () => {
    const href = buildAdminQueryHref("/admin/analytics", { q: "" });

    expect(href).toBe("/admin/analytics");
  });

  it("never emits the literal string 'undefined' for a removed key", () => {
    const href = buildAdminQueryHref("/admin/analytics", { marketplace: "shopee" }, { marketplace: undefined });

    expect(href).not.toContain("undefined");
    expect(href).toBe("/admin/analytics");
  });
});
