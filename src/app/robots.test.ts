import { describe, expect, it } from "vitest";

import robots from "./robots";

describe("robots", () => {
  it("allows the public site broadly", () => {
    const result = robots();
    const rule = Array.isArray(result.rules) ? result.rules[0] : result.rules;

    expect(rule.userAgent).toBe("*");
    expect(rule.allow).toBe("/");
  });

  it("disallows /admin, /go and /api, and never a real content path", () => {
    const result = robots();
    const rule = Array.isArray(result.rules) ? result.rules[0] : result.rules;
    const disallow = Array.isArray(rule.disallow) ? rule.disallow : [rule.disallow];

    expect(disallow).toEqual(expect.arrayContaining(["/admin", "/admin/", "/go/", "/api/"]));

    for (const contentPath of ["/deals", "/products", "/category/electronics", "/marketplace/shopee", "/"]) {
      expect(disallow.some((entry) => entry !== undefined && contentPath.startsWith(entry))).toBe(false);
    }
  });

  it("points to the fixed production sitemap URL", () => {
    expect(robots().sitemap).toBe("https://cheapskit.com/sitemap.xml");
  });
});
