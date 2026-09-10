import { describe, expect, it } from "vitest";

import { en } from "./en";
import { ms } from "./ms";
import { zhCN } from "./zh-CN";
import type { StaticContentPageCopy } from "./types";

/**
 * Q: "privacy translations updated if necessary" — Affiliate Click
 * Analytics added new data categories (device/browser info, approximate
 * unique-click measurement via a non-reversible hash, source/referrer/
 * country where available) not previously disclosed. Verifies each locale
 * actually mentions the two load-bearing concepts: a non-reversible/
 * short-lived hash (never claiming full anonymity) and that the raw IP is
 * not retained for this purpose — mirroring the keyword-based concept
 * checks already established in legal-concept-parity.test.ts.
 */
function fullText(page: StaticContentPageCopy): string {
  return [page.intro, ...page.sections.flatMap((section) => [section.heading, section.body])].join(" ").toLowerCase();
}

describe("privacy policy — Affiliate Click Analytics disclosure present in EN/MS/ZH-CN", () => {
  const CHECKS: Array<{ concept: string; en: string[]; ms: string[]; zh: string[] }> = [
    {
      concept: "non-reversible, short-lived visitor hash for approximate unique clicks",
      en: ["non-reversible"],
      ms: ["tidak boleh diterbalikkan"],
      zh: ["不可逆"],
    },
    {
      concept: "raw IP address not retained for this purpose",
      en: ["raw ip address"],
      ms: ["alamat ip mentah"],
      zh: ["原始 ip 地址"],
    },
    {
      concept: "device/browser information where applicable",
      en: ["device"],
      ms: ["peranti"],
      zh: ["设备"],
    },
  ];

  it("covers every concept", () => {
    const text = { en: fullText(en.privacy), ms: fullText(ms.privacy), zh: fullText(zhCN.privacy) };

    for (const check of CHECKS) {
      for (const locale of ["en", "ms", "zh"] as const) {
        const found = check[locale].some((keyword) => text[locale].includes(keyword.toLowerCase()));

        expect(found, `[${locale}] missing concept "${check.concept}"`).toBe(true);
      }
    }
  });

  it("explicitly disclaims full anonymity (a negated 'we do not claim this is fully anonymous' statement, never an unqualified anonymity claim)", () => {
    expect(fullText(en.privacy)).toContain("we do not claim this makes a visitor fully anonymous");
    expect(fullText(ms.privacy)).toContain("kami tidak mendakwa ini menjadikan pelawat sepenuhnya tanpa nama");
    expect(fullText(zhCN.privacy)).toContain("我们并不宣称这使访客完全匿名");
  });
});
