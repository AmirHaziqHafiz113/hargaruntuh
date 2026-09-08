import { describe, expect, it } from "vitest";

import { extractShopeeIdentityHint, buildQueueTextFromImportedRows, parseShopeeImportFile } from "./import-file-parser";
// The EXISTING queue's own entry point — reused directly (never
// reimplemented) to prove file import converges into the same queue paste
// mode already uses (task tests J/O).
import { parseQueueInput, MAX_QUEUE_ITEMS } from "@/components/admin/shopee/shopee-queue-controller";

const CSV_HEADER = "Item Id,Item Name,Price,Sales,Shop Name,Commission Rate,Commission,Product Link,Offer Link";

function csvRow(fields: {
  itemId: string;
  itemName: string;
  price: string;
  sales?: string;
  shopName: string;
  commissionRate?: string;
  commission?: string;
  productLink: string;
  offerLink: string;
}): string {
  return [
    fields.itemId,
    fields.itemName,
    fields.price,
    fields.sales ?? "10",
    fields.shopName,
    fields.commissionRate ?? "5%",
    fields.commission ?? "1.00",
    fields.productLink,
    fields.offerLink,
  ].join(",");
}

function productLink(shopId: string, itemId: string): string {
  return `https://shopee.com.my/product/${shopId}/${itemId}`;
}

const OFFER_1 = "https://s.shopee.com.my/aBcDeFgH1";
const OFFER_2 = "https://s.shopee.com.my/aBcDeFgH2";

describe("A: parses the supplied Shopee CSV export structure correctly", () => {
  it("extracts every documented field from a realistic export row", () => {
    const csv = [
      CSV_HEADER,
      csvRow({
        itemId: "123456",
        itemName: 'Toshiba 75" QLED VIDA TV',
        price: "1999.00",
        shopName: "Toshiba Official Store",
        commissionRate: "5%",
        commission: "99.95",
        productLink: productLink("987654", "123456"),
        offerLink: OFFER_1,
      }),
    ].join("\n");

    const result = parseShopeeImportFile(csv, "shopee-export.csv");

    expect(result.format).toBe("csv");
    expect(result.detected).toBe(1);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      affiliateUrl: OFFER_1,
      productUrl: productLink("987654", "123456"),
      itemId: "123456",
      itemName: 'Toshiba 75" QLED VIDA TV',
      price: 1999,
      shopName: "Toshiba Official Store",
      commissionRate: "5%",
      commission: "99.95",
    });
  });

  it("resolves column names case-insensitively with alternate spacing", () => {
    const csv = ["item id,ITEM NAME,PRICE,Shop_Name,Product Link,OFFER LINK", `1,Widget,10,Shop,${productLink("1", "2")},${OFFER_1}`].join("\n");

    const result = parseShopeeImportFile(csv, "export.csv");

    expect(result.rows[0].affiliateUrl).toBe(OFFER_1);
    expect(result.rows[0].itemName).toBe("Widget");
  });
});

describe("B: Offer Link preferred over Product Link", () => {
  it("uses Offer Link when both are present and valid", () => {
    const csv = [
      CSV_HEADER,
      csvRow({ itemId: "1", itemName: "X", price: "10", shopName: "S", productLink: productLink("1", "1"), offerLink: OFFER_1 }),
    ].join("\n");

    const result = parseShopeeImportFile(csv, "export.csv");

    expect(result.rows[0].affiliateUrl).toBe(OFFER_1);
  });

  it("falls back to Product Link when Offer Link is blank", () => {
    const csv = [
      "Item Id,Item Name,Price,Shop Name,Product Link,Offer Link",
      `1,X,10,S,${productLink("1", "1")},`,
    ].join("\n");

    const result = parseShopeeImportFile(csv, "export.csv");

    expect(result.rows[0].affiliateUrl).toBe(productLink("1", "1"));
  });

  it("falls back to Product Link when Offer Link is not a valid Shopee URL", () => {
    const csv = [
      "Item Id,Item Name,Price,Shop Name,Product Link,Offer Link",
      `1,X,10,S,${productLink("1", "1")},not-a-url`,
    ].join("\n");

    const result = parseShopeeImportFile(csv, "export.csv");

    expect(result.rows[0].affiliateUrl).toBe(productLink("1", "1"));
  });
});

describe("C: exact affiliate URL preserved", () => {
  it("preserves the Offer Link byte-for-byte, including its tracking path", () => {
    const trackedOffer = "https://s.shopee.com.my/aBcDeF?smtt=0.0.0&utm_source=affiliate&aff_sub=CampaignX";
    const csv = [CSV_HEADER, csvRow({ itemId: "1", itemName: "X", price: "10", shopName: "S", productLink: productLink("1", "1"), offerLink: trackedOffer })].join(
      "\n"
    );

    const result = parseShopeeImportFile(csv, "export.csv");

    expect(result.rows[0].affiliateUrl).toBe(trackedOffer);
  });
});

describe("D: CSV duplicates removed", () => {
  it("dedupes two rows sharing the same shopId+itemId (via Product Link), even with different Offer Links", () => {
    const csv = [
      CSV_HEADER,
      csvRow({ itemId: "1", itemName: "X", price: "10", shopName: "S", productLink: productLink("55", "77"), offerLink: OFFER_1 }),
      csvRow({ itemId: "1", itemName: "X (dup)", price: "10", shopName: "S", productLink: productLink("55", "77"), offerLink: OFFER_2 }),
    ].join("\n");

    const result = parseShopeeImportFile(csv, "export.csv");

    expect(result.detected).toBe(2);
    expect(result.validLinks).toBe(2);
    expect(result.duplicatesRemoved).toBe(1);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].affiliateUrl).toBe(OFFER_1);
  });

  it("dedupes by exact normalized affiliate URL when no shopId/itemId is resolvable", () => {
    const csv = ["Item Id,Item Name,Price,Shop Name,Offer Link", `,X,10,S,${OFFER_1}`, `,X,10,S,${OFFER_1}/`].join("\n");

    const result = parseShopeeImportFile(csv, "export.csv");

    expect(result.duplicatesRemoved).toBe(1);
    expect(result.rows).toHaveLength(1);
  });
});

describe("E: JSON array imports", () => {
  it("parses a plain array of product objects", () => {
    const json = JSON.stringify([
      { itemId: "1", itemName: "Khind Table Fan", price: 89, shopName: "Khind", productLink: productLink("1", "1"), offerLink: OFFER_1 },
      { itemId: "2", itemName: "Dyson V8", price: 1899, shopName: "Dyson", productLink: productLink("2", "2"), offerLink: OFFER_2 },
    ]);

    const result = parseShopeeImportFile(json, "export.json");

    expect(result.format).toBe("json");
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({ affiliateUrl: OFFER_1, itemName: "Khind Table Fan", price: 89 });
  });
});

describe("F: JSON nested-array imports", () => {
  it("finds the array inside an object using a common container key", () => {
    const json = JSON.stringify({
      exportedAt: "2026-01-01",
      items: [{ itemId: "1", itemName: "Widget", price: 10, offerLink: OFFER_1, productLink: productLink("1", "1") }],
    });

    const result = parseShopeeImportFile(json, "export.json");

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].affiliateUrl).toBe(OFFER_1);
  });

  it("finds an array under an unrecognized key as a last resort", () => {
    const json = JSON.stringify({ myWeirdKey: [{ itemId: "1", offerLink: OFFER_1, productLink: productLink("1", "1") }] });

    const result = parseShopeeImportFile(json, "export.json");

    expect(result.rows).toHaveLength(1);
  });
});

describe("G: TXT URLs import", () => {
  it("extracts one Shopee URL per line", () => {
    const txt = [OFFER_1, OFFER_2, productLink("9", "9")].join("\n");

    const result = parseShopeeImportFile(txt, "links.txt");

    expect(result.format).toBe("txt");
    expect(result.detected).toBe(3);
    expect(result.rows).toHaveLength(3);
    expect(result.rows.map((r) => r.affiliateUrl)).toEqual([OFFER_1, OFFER_2, productLink("9", "9")]);
  });

  it("ignores blank lines", () => {
    const txt = [OFFER_1, "", "   ", OFFER_2].join("\n");

    const result = parseShopeeImportFile(txt, "links.txt");

    expect(result.detected).toBe(2);
  });

  it("extracts a Shopee URL embedded within a line of free text", () => {
    const txt = `Check this out: ${OFFER_1} great deal!`;

    const result = parseShopeeImportFile(txt, "links.txt");

    expect(result.rows[0].affiliateUrl).toBe(OFFER_1);
  });
});

describe("H: malformed file handled", () => {
  it("reports a fatal error for unparseable JSON, never throwing", () => {
    const result = parseShopeeImportFile("{ this is not json", "export.json");

    expect(result.fatalError).toBeTruthy();
    expect(result.rows).toEqual([]);
  });

  it("reports a fatal error when JSON has no findable array", () => {
    const result = parseShopeeImportFile(JSON.stringify({ foo: "bar" }), "export.json");

    expect(result.fatalError).toBeTruthy();
  });

  it("handles an empty CSV file", () => {
    const result = parseShopeeImportFile("", "export.csv");

    expect(result.rows).toEqual([]);
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it("handles an empty TXT file", () => {
    const result = parseShopeeImportFile("", "links.txt");

    expect(result.rows).toEqual([]);
  });

  it("reports an error for an unsupported file extension", () => {
    const result = parseShopeeImportFile("anything", "export.xlsx");

    expect(result.fatalError).toBeTruthy();
  });

  it("skips a malformed CSV row (fewer columns than the header) as invalid rather than throwing", () => {
    const csv = [CSV_HEADER, "1,Incomplete Row"].join("\n");

    const result = parseShopeeImportFile(csv, "export.csv");

    expect(result.rows).toEqual([]);
    expect(result.invalidRows).toBe(1);
  });
});

describe("I: non-Shopee URLs rejected", () => {
  it("does not treat an Amazon/Lazada link as a valid Shopee link", () => {
    const csv = ["Item Id,Item Name,Price,Shop Name,Product Link,Offer Link", "1,X,10,S,https://www.lazada.com.my/products/x-i123.html,https://amzn.to/abc"].join(
      "\n"
    );

    const result = parseShopeeImportFile(csv, "export.csv");

    expect(result.rows).toEqual([]);
    expect(result.invalidRows).toBe(1);
  });

  it("rejects a TXT line containing only a non-Shopee URL", () => {
    const result = parseShopeeImportFile("https://www.lazada.com.my/products/x-i123.html", "links.txt");

    expect(result.rows).toEqual([]);
    expect(result.invalidRows).toBe(1);
  });

  it("generic fallback prefers a Shopee shortlink over a Shopee product URL when both appear in an unrecognized cell", () => {
    const csv = ["Notes", `See ${productLink("1", "1")} or ${OFFER_1} for reference`].join("\n");

    const result = parseShopeeImportFile(csv, "export.csv");

    expect(result.rows[0].affiliateUrl).toBe(OFFER_1);
  });
});

describe("K: file price is never treated as authoritative — it is exposed only as an optional hint field", () => {
  it("the parsed row's price is a plain optional number, carrying no 'verified'/'authoritative' marker", () => {
    const csv = [CSV_HEADER, csvRow({ itemId: "1", itemName: "X", price: "999.99", shopName: "S", productLink: productLink("1", "1"), offerLink: OFFER_1 })].join(
      "\n"
    );

    const result = parseShopeeImportFile(csv, "export.csv");

    expect(result.rows[0].price).toBe(999.99);
    // The row shape carries nothing beyond a plain optional `price` hint —
    // no `verifiedPrice`/`currentPrice`/`authoritative` field exists on it
    // at all, so nothing downstream could mistake it for a captured fact.
    expect(Object.keys(result.rows[0]).sort()).toEqual(
      ["affiliateUrl", "shopId", "itemId", "itemName", "price", "productUrl", "shopName", "commissionRate", "commission"].sort()
    );
  });

  it("a row missing a price is still valid — price is a hint, never required", () => {
    const csv = ["Item Id,Item Name,Shop Name,Product Link,Offer Link", `1,X,S,${productLink("1", "1")},${OFFER_1}`].join("\n");

    const result = parseShopeeImportFile(csv, "export.csv");

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].price).toBeUndefined();
  });
});

describe("extractShopeeIdentityHint", () => {
  it("extracts shopId/itemId from a /product/{shopId}/{itemId} URL", () => {
    expect(extractShopeeIdentityHint(productLink("111", "222"))).toEqual({ shopId: "111", itemId: "222" });
  });

  it("extracts shopId/itemId from the canonical -i.{shopId}.{itemId} path shape", () => {
    expect(extractShopeeIdentityHint("https://shopee.com.my/Some-Product-Name-i.111.222")).toEqual({ shopId: "111", itemId: "222" });
  });

  it("returns null for a shortlink (no identity in its own URL)", () => {
    expect(extractShopeeIdentityHint(OFFER_1)).toBeNull();
  });

  it("returns null for undefined/invalid input", () => {
    expect(extractShopeeIdentityHint(undefined)).toBeNull();
    expect(extractShopeeIdentityHint("not a url")).toBeNull();
  });
});

describe("J: paste and file import both enter the SAME existing queue", () => {
  it("a file-imported batch, converted to text, is accepted by the EXISTING parseQueueInput exactly like a pasted batch would be", () => {
    const txt = [OFFER_1, OFFER_2].join("\n");
    const fileResult = parseShopeeImportFile(txt, "links.txt");

    const rawText = buildQueueTextFromImportedRows(fileResult.rows);
    const queueParsed = parseQueueInput(rawText);

    // Exactly what a paste of the same two links would have produced —
    // proving both paths converge on the identical existing queue entry
    // point, never a second/parallel enqueue implementation.
    expect(queueParsed.urls).toEqual([OFFER_1, OFFER_2]);

    const pastedEquivalent = parseQueueInput([OFFER_1, OFFER_2].join("\n"));
    expect(queueParsed).toEqual(pastedEquivalent);
  });
});

describe("O: >50 rows respects the existing queue limit", () => {
  it("a file with more than 50 valid unique products is still capped at MAX_QUEUE_ITEMS by the EXISTING queue logic, with truncation clearly reported", () => {
    const lines = Array.from({ length: 60 }, (_, i) => `https://s.shopee.com.my/token-${i}`);
    const fileResult = parseShopeeImportFile(lines.join("\n"), "links.txt");

    expect(fileResult.rows).toHaveLength(60); // the parser itself does not truncate — that stays the existing queue's job

    const rawText = buildQueueTextFromImportedRows(fileResult.rows);
    const queueParsed = parseQueueInput(rawText);

    expect(queueParsed.truncated).toBe(true);
    expect(queueParsed.urls).toHaveLength(MAX_QUEUE_ITEMS);
    expect(queueParsed.urls).toEqual(lines.slice(0, MAX_QUEUE_ITEMS));
  });

  it("a file with exactly 50 or fewer valid products is never truncated", () => {
    const lines = Array.from({ length: 50 }, (_, i) => `https://s.shopee.com.my/token-${i}`);
    const fileResult = parseShopeeImportFile(lines.join("\n"), "links.txt");
    const queueParsed = parseQueueInput(buildQueueTextFromImportedRows(fileResult.rows));

    expect(queueParsed.truncated).toBe(false);
    expect(queueParsed.urls).toHaveLength(50);
  });
});
