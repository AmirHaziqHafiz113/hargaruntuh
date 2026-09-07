import { describe, expect, it } from "vitest";

import { validateCapturedShopeeFacts } from "./validate-captured-facts";

const VALID_PAYLOAD = {
  shopId: "1782513713",
  itemId: "42534045317",
  title: "Haier 20KG Washer",
  currentPrice: 100,
  priceQualifier: "NORMAL",
  referencePrice: 150,
  currency: "myr",
  availability: "in_stock",
  imageUrl: "https://cf.shopee.com.my/file/washer.jpg",
  canonicalUrl: "https://shopee.com.my/opaanlp/1782513713/42534045317",
};

describe("validateCapturedShopeeFacts", () => {
  it("accepts a well-formed payload and normalizes currency/availability", () => {
    const result = validateCapturedShopeeFacts(VALID_PAYLOAD);

    expect(result).toEqual({
      ok: true,
      value: {
        shopId: "1782513713",
        itemId: "42534045317",
        title: "Haier 20KG Washer",
        currentPrice: 100,
        priceQualifier: "NORMAL",
        referencePrice: 150,
        currency: "MYR",
        availability: "in_stock",
        imageUrl: "https://cf.shopee.com.my/file/washer.jpg",
        canonicalUrl: "https://shopee.com.my/opaanlp/1782513713/42534045317",
      },
    });
  });

  it("AFTER-VOUCHER SAFETY: normalizes an unrecognised/absent priceQualifier to UNKNOWN, never silently to NORMAL", () => {
    const withoutQualifier = { ...VALID_PAYLOAD };

    delete (withoutQualifier as { priceQualifier?: unknown }).priceQualifier;

    const result = validateCapturedShopeeFacts(withoutQualifier);

    expect(result.ok).toBe(true);

    if (result.ok) {
      expect(result.value.priceQualifier).toBe("UNKNOWN");
    }
  });

  it("accepts AFTER_VOUCHER as a valid priceQualifier", () => {
    const result = validateCapturedShopeeFacts({ ...VALID_PAYLOAD, priceQualifier: "AFTER_VOUCHER" });

    expect(result.ok).toBe(true);

    if (result.ok) {
      expect(result.value.priceQualifier).toBe("AFTER_VOUCHER");
    }
  });

  it("rejects a non-digits shopId", () => {
    const result = validateCapturedShopeeFacts({ ...VALID_PAYLOAD, shopId: "abc" });

    expect(result.ok).toBe(false);
  });

  it("rejects a non-digits itemId", () => {
    const result = validateCapturedShopeeFacts({ ...VALID_PAYLOAD, itemId: "not-a-number" });

    expect(result.ok).toBe(false);
  });

  it("rejects a blank title", () => {
    const result = validateCapturedShopeeFacts({ ...VALID_PAYLOAD, title: "   " });

    expect(result.ok).toBe(false);
  });

  it("rejects a missing/invalid currentPrice", () => {
    expect(validateCapturedShopeeFacts({ ...VALID_PAYLOAD, currentPrice: undefined }).ok).toBe(false);
    expect(validateCapturedShopeeFacts({ ...VALID_PAYLOAD, currentPrice: "not-a-price" }).ok).toBe(false);
    expect(validateCapturedShopeeFacts({ ...VALID_PAYLOAD, currentPrice: -5 }).ok).toBe(false);
    expect(validateCapturedShopeeFacts({ ...VALID_PAYLOAD, currentPrice: 0 }).ok).toBe(false);
  });

  it("normalizes a referencePrice that is not genuinely higher than currentPrice to null, never rejecting the payload", () => {
    const result = validateCapturedShopeeFacts({ ...VALID_PAYLOAD, referencePrice: 100 });

    expect(result).toMatchObject({ ok: true, value: { currentPrice: 100, referencePrice: null } });
  });

  it("defaults a missing referencePrice to null", () => {
    const withoutReference = { ...VALID_PAYLOAD, referencePrice: undefined };
    const result = validateCapturedShopeeFacts(withoutReference);

    expect(result).toMatchObject({ ok: true, value: { referencePrice: null } });
  });

  it("defaults an unrecognised availability value to 'unknown'", () => {
    const result = validateCapturedShopeeFacts({ ...VALID_PAYLOAD, availability: "definitely_in_stock" });

    expect(result).toMatchObject({ ok: true, value: { availability: "unknown" } });
  });

  it("drops a non-http(s) imageUrl/canonicalUrl rather than rejecting the payload", () => {
    const result = validateCapturedShopeeFacts({
      ...VALID_PAYLOAD,
      imageUrl: "javascript:alert(1)",
      canonicalUrl: "not a url",
    });

    expect(result).toMatchObject({ ok: true, value: { imageUrl: null, canonicalUrl: null } });
  });

  it("rejects a non-object payload", () => {
    expect(validateCapturedShopeeFacts(null as never).ok).toBe(false);
  });
});
