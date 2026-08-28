import { describe, expect, it } from "vitest";

import { isAdminPath } from "./section";

describe("isAdminPath", () => {
  it("matches /admin itself", () => {
    expect(isAdminPath("/admin")).toBe(true);
  });

  it("matches /admin sub-paths", () => {
    expect(isAdminPath("/admin/sources")).toBe(true);
    expect(isAdminPath("/admin/imports/123")).toBe(true);
    expect(isAdminPath("/admin/login")).toBe(true);
  });

  it("does not match public paths", () => {
    expect(isAdminPath("/")).toBe(false);
    expect(isAdminPath("/deals")).toBe(false);
    expect(isAdminPath("/products/some-slug")).toBe(false);
  });

  it("does not match a path that merely starts with the /admin substring", () => {
    expect(isAdminPath("/admincenter")).toBe(false);
    expect(isAdminPath("/admin-portal")).toBe(false);
  });
});
