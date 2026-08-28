import { describe, expect, it } from "vitest";

import { buildShopeeProductUrl } from "./url";

describe("buildShopeeProductUrl", () => {
  it("builds Shopee's canonical i.{shopId}.{itemId} URL pattern", () => {
    const url = buildShopeeProductUrl({ shopId: "12345", itemId: "67890", title: "Wireless Earbuds" });

    expect(url).toBe("https://shopee.com.my/wireless-earbuds-i.12345.67890");
    expect(() => new URL(url)).not.toThrow();
  });

  it("falls back to a generic slug when no title is given", () => {
    const url = buildShopeeProductUrl({ shopId: "1", itemId: "2" });

    expect(url).toBe("https://shopee.com.my/product-i.1.2");
  });

  it("strips characters that are not URL-safe out of the title", () => {
    const url = buildShopeeProductUrl({ shopId: "1", itemId: "2", title: "50% Off!! Café Édition™" });

    expect(url).toMatch(/^https:\/\/shopee\.com\.my\/[a-z0-9-]+-i\.1\.2$/);
  });

  it("throws when shopId is blank", () => {
    expect(() => buildShopeeProductUrl({ shopId: "  ", itemId: "2" })).toThrow();
  });

  it("throws when itemId is blank", () => {
    expect(() => buildShopeeProductUrl({ shopId: "1", itemId: "" })).toThrow();
  });
});
