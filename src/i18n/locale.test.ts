import { describe, expect, it } from "vitest";

import { getAllowedLocales, getDefaultLocale, isLocaleAllowedForCountry, resolveLocale } from "./locale";

describe("resolveLocale — CN", () => {
  it("no cookie -> zh-CN", () => {
    expect(resolveLocale("CN", null)).toBe("zh-CN");
    expect(resolveLocale("CN", undefined)).toBe("zh-CN");
  });

  it("zh-CN -> zh-CN", () => {
    expect(resolveLocale("CN", "zh-CN")).toBe("zh-CN");
  });

  it("en -> en", () => {
    expect(resolveLocale("CN", "en")).toBe("en");
  });

  it("ms (not allowed for CN) -> zh-CN", () => {
    expect(resolveLocale("CN", "ms")).toBe("zh-CN");
  });
});

describe("resolveLocale — MY", () => {
  it("no cookie -> en", () => {
    expect(resolveLocale("MY", null)).toBe("en");
  });

  it("en -> en", () => {
    expect(resolveLocale("MY", "en")).toBe("en");
  });

  it("ms -> ms", () => {
    expect(resolveLocale("MY", "ms")).toBe("ms");
  });

  it("zh-CN (not allowed for MY) -> en", () => {
    expect(resolveLocale("MY", "zh-CN")).toBe("en");
  });
});

describe("resolveLocale — OTHER", () => {
  it("no cookie -> en", () => {
    expect(resolveLocale("OTHER", null)).toBe("en");
  });

  it("en -> en", () => {
    expect(resolveLocale("OTHER", "en")).toBe("en");
  });

  it("ms (not allowed for OTHER) -> en", () => {
    expect(resolveLocale("OTHER", "ms")).toBe("en");
  });

  it("zh-CN (not allowed for OTHER) -> en", () => {
    expect(resolveLocale("OTHER", "zh-CN")).toBe("en");
  });
});

describe("resolveLocale — malformed input", () => {
  it("a malformed locale string behaves exactly like no cookie, for every country", () => {
    expect(resolveLocale("CN", "banana")).toBe("zh-CN");
    expect(resolveLocale("MY", "fr-FR")).toBe("en");
    expect(resolveLocale("OTHER", "")).toBe("en");
    expect(resolveLocale("OTHER", "EN")).toBe("en"); // case-sensitive: "EN" is not the Locale "en"
  });

  it("an unrecognized country bucket cannot occur through the public type, but resolveLocale still degrades safely if forced", () => {
    // @ts-expect-error — deliberately passing an invalid bucket to prove the matrix lookup doesn't throw.
    expect(() => resolveLocale("XX", null)).not.toThrow();
  });
});

describe("getAllowedLocales / getDefaultLocale", () => {
  it("matches the exact required matrix", () => {
    expect(getDefaultLocale("CN")).toBe("zh-CN");
    expect(getAllowedLocales("CN")).toEqual(["zh-CN", "en"]);

    expect(getDefaultLocale("MY")).toBe("en");
    expect(getAllowedLocales("MY")).toEqual(["en", "ms"]);

    expect(getDefaultLocale("OTHER")).toBe("en");
    expect(getAllowedLocales("OTHER")).toEqual(["en"]);
  });
});

describe("isLocaleAllowedForCountry", () => {
  it("CN attempting ms is rejected", () => {
    expect(isLocaleAllowedForCountry("ms", "CN")).toBe(false);
  });

  it("MY attempting zh-CN is rejected", () => {
    expect(isLocaleAllowedForCountry("zh-CN", "MY")).toBe(false);
  });

  it("OTHER attempting ms is rejected", () => {
    expect(isLocaleAllowedForCountry("ms", "OTHER")).toBe(false);
  });

  it("OTHER attempting zh-CN is rejected", () => {
    expect(isLocaleAllowedForCountry("zh-CN", "OTHER")).toBe(false);
  });

  it("rejects a non-Locale string outright", () => {
    expect(isLocaleAllowedForCountry("fr", "CN")).toBe(false);
  });
});
