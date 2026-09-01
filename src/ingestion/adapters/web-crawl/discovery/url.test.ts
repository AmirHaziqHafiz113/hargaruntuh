import { describe, expect, it } from "vitest";

import { isLikelyNonPageResource, isWithinSourceRootPath, isWithinSourceScope, normalizeCandidateUrl } from "./url";

describe("normalizeCandidateUrl", () => {
  it("accepts an absolute same-site URL", () => {
    const result = normalizeCandidateUrl("https://www.example.com/product/1234", "https://www.example.com/");

    expect(result.ok).toBe(true);
    expect(result.ok && result.value.href).toBe("https://www.example.com/product/1234");
    expect(result.ok && result.value.pathname).toBe("/product/1234");
  });

  it("resolves a relative href against the base URL", () => {
    const result = normalizeCandidateUrl("/category/shoes", "https://www.example.com/some/page");

    expect(result.ok).toBe(true);
    expect(result.ok && result.value.href).toBe("https://www.example.com/category/shoes");
  });

  it("strips the fragment", () => {
    const result = normalizeCandidateUrl("/sale#top", "https://www.example.com/");

    expect(result.ok).toBe(true);
    expect(result.ok && result.value.href).toBe("https://www.example.com/sale");
  });

  it("rejects a javascript: href", () => {
    expect(normalizeCandidateUrl("javascript:alert(1)", "https://www.example.com/").ok).toBe(false);
  });

  it("rejects a mailto: href", () => {
    expect(normalizeCandidateUrl("mailto:hello@example.com", "https://www.example.com/").ok).toBe(false);
  });

  it("rejects a tel: href", () => {
    expect(normalizeCandidateUrl("tel:+60123456789", "https://www.example.com/").ok).toBe(false);
  });

  it("rejects a data: href", () => {
    expect(normalizeCandidateUrl("data:text/html,<script>1</script>", "https://www.example.com/").ok).toBe(false);
  });

  it("rejects credentials embedded in the resolved URL", () => {
    expect(normalizeCandidateUrl("https://user:pass@www.example.com/", "https://www.example.com/").ok).toBe(false);
  });

  it("rejects a resolved private-IP literal even from a relative href on a public base", () => {
    expect(normalizeCandidateUrl("//10.0.0.5/internal", "https://www.example.com/").ok).toBe(false);
  });

  it("rejects a malformed href", () => {
    expect(normalizeCandidateUrl("http://", "https://www.example.com/").ok).toBe(false);
  });
});

describe("isWithinSourceScope", () => {
  it("allows the exact configured hostname", () => {
    expect(isWithinSourceScope("www.example.com", "www.example.com")).toBe(true);
  });

  it("allows the www/bare twin", () => {
    expect(isWithinSourceScope("example.com", "www.example.com")).toBe(true);
    expect(isWithinSourceScope("www.example.com", "example.com")).toBe(true);
  });

  it("allows a genuine subdomain", () => {
    expect(isWithinSourceScope("shop.example.com", "www.example.com")).toBe(true);
  });

  it("rejects an external, unrelated domain", () => {
    expect(isWithinSourceScope("other-retailer.com", "www.example.com")).toBe(false);
  });

  it("rejects a lookalike domain crafted to pass a naive endsWith check", () => {
    expect(isWithinSourceScope("example.com.evil.example", "example.com")).toBe(false);
  });
});

describe("isWithinSourceRootPath — retailer root-path scope (Part A)", () => {
  it("root '/' allows anything on the hostname (Senheng-style, unchanged)", () => {
    expect(isWithinSourceRootPath("/hot-deals/", "/")).toBe(true);
    expect(isWithinSourceRootPath("/anything/at/all", "/")).toBe(true);
  });

  it("an empty root pathname behaves the same as '/'", () => {
    expect(isWithinSourceRootPath("/anything", "")).toBe(true);
  });

  it("a meaningful root path allows descendants", () => {
    expect(isWithinSourceRootPath("/my/deals", "/my/")).toBe(true);
    expect(isWithinSourceRootPath("/my/products/foo", "/my/")).toBe(true);
    expect(isWithinSourceRootPath("/my/", "/my/")).toBe(true);
  });

  it("allows the root path itself without a trailing slash", () => {
    expect(isWithinSourceRootPath("/my", "/my/")).toBe(true);
  });

  it("rejects a sibling locale/root section", () => {
    expect(isWithinSourceRootPath("/fr/deals", "/my/")).toBe(false);
    expect(isWithinSourceRootPath("/us/deals", "/my/")).toBe(false);
    expect(isWithinSourceRootPath("/africa-fr/foo", "/my/")).toBe(false);
  });

  it("does not falsely match a sibling path that merely starts with the same prefix text", () => {
    // /my/ must not match /mystore/... — a naive startsWith on the raw
    // (non-slash-anchored) prefix would incorrectly allow this.
    expect(isWithinSourceRootPath("/mystore/deals", "/my/")).toBe(false);
  });

  it("normalizes a root path with no trailing slash the same way", () => {
    expect(isWithinSourceRootPath("/my/deals", "/my")).toBe(true);
    expect(isWithinSourceRootPath("/fr/deals", "/my")).toBe(false);
  });
});

describe("isLikelyNonPageResource", () => {
  it("flags common static asset extensions", () => {
    expect(isLikelyNonPageResource("/assets/logo.png")).toBe(true);
    expect(isLikelyNonPageResource("/styles/app.css")).toBe(true);
    expect(isLikelyNonPageResource("/scripts/app.js")).toBe(true);
    expect(isLikelyNonPageResource("/files/catalog.pdf")).toBe(true);
  });

  it("does not flag an ordinary content path", () => {
    expect(isLikelyNonPageResource("/product/wireless-mouse")).toBe(false);
    expect(isLikelyNonPageResource("/")).toBe(false);
  });
});
