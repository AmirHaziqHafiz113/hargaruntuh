import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const manifestPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

describe("manifest.json — cart-discount capture removed (task Part 1)", () => {
  it("K: no content script references shopee-cart-capture.js or matches /cart*", () => {
    for (const entry of manifest.content_scripts) {
      expect(entry.js).not.toContain("content/shopee-cart-capture.js");
      expect(entry.matches.some((match) => match.includes("/cart"))).toBe(false);
    }
  });

  it("K: web_accessible_resources no longer lists cart-extract.js or cart-capture-session.js", () => {
    const resources = manifest.web_accessible_resources.flatMap((entry) => entry.resources);

    expect(resources).not.toContain("src/cart-extract.js");
    expect(resources).not.toContain("src/cart-capture-session.js");
  });

  it("web_accessible_resources includes the new automatic Price Breakdown reveal module", () => {
    const resources = manifest.web_accessible_resources.flatMap((entry) => entry.resources);

    expect(resources).toContain("src/price-breakdown-extract.js");
    expect(resources).toContain("src/price-breakdown-reveal.js");
  });

  it("exactly two content scripts remain: admin-bridge and the product-page capture script", () => {
    const allJs = manifest.content_scripts.flatMap((entry) => entry.js);

    expect(allJs).toEqual(["content/admin-bridge.js", "content/shopee-capture.js"]);
  });
});

describe("manifest.json — active Shopee deal revalidation (task Part B)", () => {
  it("grants the alarms permission, required for periodic rechecks", () => {
    expect(manifest.permissions).toContain("alarms");
  });

  it("adds no unrelated broad permission alongside alarms", () => {
    expect(manifest.permissions.sort()).toEqual(["alarms", "storage", "tabs"]);
  });

  it("host_permissions stay scoped to Shopee Malaysia and the existing Cheapskit admin Shopee route — never broadened", () => {
    expect(manifest.host_permissions.sort()).toEqual(
      [
        "http://localhost:3000/admin/sources/shopee*",
        "https://cheapskit.com/admin/sources/shopee*",
        "https://shopee.com.my/*",
        "https://*.shopee.com.my/*",
      ].sort()
    );
  });

  it("no externally_connectable / broad <all_urls> was introduced", () => {
    expect(manifest.externally_connectable).toBeUndefined();
    expect(JSON.stringify(manifest)).not.toContain("<all_urls>");
  });
});
