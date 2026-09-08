import { describe, expect, it } from "vitest";

import { en } from "./en";
import { ms } from "./ms";
import { zhCN } from "./zh-CN";
import type { StaticContentPageCopy } from "./types";

/**
 * H/I/J: verifies EN/MS/ZH-CN actually cover the same substantive legal
 * concepts, not just a matching section count. Each concept lists a small
 * set of language-specific keywords/phrases that were used verbatim while
 * drafting that concept's section in each locale (verified against the
 * dictionary source at draft time) — a concept is considered present in a
 * locale if the page's full text contains at least one of its keywords.
 */

function fullText(page: StaticContentPageCopy): string {
  return [page.intro, ...page.sections.flatMap((section) => [section.heading, section.body])]
    .join(" ")
    .toLowerCase();
}

interface ConceptCheck {
  concept: string;
  en: string[];
  ms: string[];
  zh: string[];
}

function assertConcepts(pageOf: (locale: "en" | "ms" | "zh") => StaticContentPageCopy, checks: ConceptCheck[]): void {
  const text = { en: fullText(pageOf("en")), ms: fullText(pageOf("ms")), zh: fullText(pageOf("zh")) };

  for (const check of checks) {
    for (const locale of ["en", "ms", "zh"] as const) {
      const keywords = check[locale];
      const found = keywords.some((keyword) => text[locale].includes(keyword.toLowerCase()));

      expect(found, `[${locale}] missing concept "${check.concept}" (looked for ${JSON.stringify(keywords)})`).toBe(true);
    }
  }
}

describe("H: Terms — critical concepts present in EN/MS/ZH-CN", () => {
  const TERMS_CONCEPTS: ConceptCheck[] = [
    { concept: "nature of Cheapskit", en: ["deal-discovery and price-comparison"], ms: ["penemuan tawaran dan perbandingan harga"], zh: ["优惠发现与比价"] },
    { concept: "deal/price methodology", en: ["methodology"], ms: ["metodologi"], zh: ["方法论"] },
    { concept: "timestamps/freshness", en: ["timestamp"], ms: ["cap masa"], zh: ["时间戳"] },
    { concept: "affiliate relationships", en: ["affiliate"], ms: ["gabungan"], zh: ["联盟"] },
    { concept: "not the retailer/seller", en: ["not the retailer or seller", "cheapskit is not"], ms: ["bukan peruncit", "bukan penjual"], zh: ["并非商家", "并非"] },
    { concept: "third-party purchases (merchant, not Cheapskit)", en: ["merchant", "peniaga"], ms: ["peniaga"], zh: ["商家"] },
    { concept: "no lowest-price guarantee", en: ["lowest price"], ms: ["harga terendah"], zh: ["最低价格"] },
    { concept: "AI-assisted judgement", en: ["ai-assisted", "artificial intelligence"], ms: ["ai"], zh: ["人工智能"] },
    { concept: "mandatory consumer rights preserved", en: ["mandatory law"], ms: ["undang-undang mandatori"], zh: ["强制性法律"] },
    { concept: "Malaysian governing law", en: ["laws of malaysia"], ms: ["undang-undang malaysia"], zh: ["马来西亚法律"] },
    { concept: "changes/contact/disputes", en: ["changes to these terms", "dispute"], ms: ["perubahan kepada terma", "pertikaian"], zh: ["条款变更", "争议"] },
  ];

  it("covers every critical concept", () => {
    assertConcepts((locale) => (locale === "en" ? en.terms : locale === "ms" ? ms.terms : zhCN.terms), TERMS_CONCEPTS);
  });
});

describe("I: Privacy — critical concepts present in EN/MS/ZH-CN", () => {
  const PRIVACY_CONCEPTS: ConceptCheck[] = [
    { concept: "categories of personal data collected", en: ["personal data"], ms: ["data peribadi"], zh: ["个人数据"] },
    { concept: "email/alerts", en: ["price alert", "email"], ms: ["makluman harga", "e-mel"], zh: ["降价提醒", "电子邮箱"] },
    { concept: "technical/log/device information", en: ["ip address"], ms: ["alamat ip"], zh: ["ip 地址", "ip地址"] },
    { concept: "cookies/local storage", en: ["cookies"], ms: ["kuki"], zh: ["cookie"] },
    { concept: "affiliate tracking/referral data", en: ["referral"], ms: ["rujukan"], zh: ["推荐"] },
    { concept: "purposes of processing", en: ["process your information", "process the limited personal data"], ms: ["memproses maklumat"], zh: ["处理你信息的目的", "处理"] },
    { concept: "service providers", en: ["service providers"], ms: ["pembekal perkhidmatan"], zh: ["服务提供商"] },
    { concept: "cross-border processing", en: ["cross-border"], ms: ["rentas sempadan"], zh: ["跨境"] },
    { concept: "retention", en: ["retention", "retain"], ms: ["penyimpanan"], zh: ["保留"] },
    { concept: "security", en: ["security measures", "secure"], ms: ["keselamatan"], zh: ["安全"] },
    { concept: "PDPA access/correction rights", en: ["personal data protection act"], ms: ["akta perlindungan data peribadi"], zh: ["个人数据保护法"] },
    { concept: "withdrawal of consent", en: ["withdraw"], ms: ["menarik balik", "penarikan balik"], zh: ["撤回"] },
    { concept: "complaints/contact", en: ["complaint"], ms: ["aduan"], zh: ["投诉"] },
    { concept: "minors", en: ["children"], ms: ["kanak-kanak"], zh: ["儿童"] },
    { concept: "breach handling", en: ["breach"], ms: ["kebocoran"], zh: ["泄露"] },
    { concept: "policy changes", en: ["update this privacy policy", "policy changes"], ms: ["perubahan dasar", "kemas kini"], zh: ["政策变更", "更新"] },
  ];

  it("covers every critical concept", () => {
    assertConcepts((locale) => (locale === "en" ? en.privacy : locale === "ms" ? ms.privacy : zhCN.privacy), PRIVACY_CONCEPTS);
  });
});

describe("J: Affiliate Disclosure — critical concepts present in EN/MS/ZH-CN", () => {
  const AFFILIATE_CONCEPTS: ConceptCheck[] = [
    { concept: "Cheapskit may earn commissions", en: ["commission"], ms: ["komisen"], zh: ["佣金"] },
    { concept: "no extra cost from affiliate attribution", en: ["does not increase"], ms: ["tidak meningkatkan"], zh: ["不会提高"] },
    { concept: "affiliate status does not prove deal quality", en: ["does not, by itself, establish", "does not make"], ms: ["tidak menjadikan"], zh: ["不代表"] },
    { concept: "independent pricing/value evaluation", en: ["verified pricing and value facts"], ms: ["fakta harga dan nilai yang disahkan"], zh: ["经核实的价格与价值事实"] },
    { concept: "merchant handles fulfilment/refund/warranty", en: ["fulfilment", "refund"], ms: ["pemenuhan", "bayaran balik"], zh: ["履约", "退款"] },
    { concept: "tracking/cookies may be used", en: ["cookies"], ms: ["kuki"], zh: ["cookie"] },
    { concept: "prices may change", en: ["prices can change", "can change after"], ms: ["harga boleh berubah"], zh: ["可能发生变化"] },
    { concept: "verify final checkout price", en: ["verify the final price"], ms: ["sahkan harga akhir"], zh: ["核实最终价格"] },
  ];

  it("covers every critical concept", () => {
    assertConcepts(
      (locale) => (locale === "en" ? en.affiliateDisclosure : locale === "ms" ? ms.affiliateDisclosure : zhCN.affiliateDisclosure),
      AFFILIATE_CONCEPTS
    );
  });
});

describe("K: no placeholder/lorem content in any locale's legal pages", () => {
  // Word-bounded so short generic tokens (e.g. "todo") don't false-positive
  // inside real words (e.g. Malay "metodologi").
  const PLACEHOLDER_PATTERNS = [/lorem ipsum/i, /\btodo\b/i, /\btbd\b/i, /placeholder/i, /\bxxx\b/i, /fixme/i];

  it.each([
    ["en", en],
    ["ms", ms],
    ["zh-CN", zhCN],
  ] as const)("%s legal pages contain no placeholder markers", (_locale, dictionary) => {
    for (const page of [dictionary.terms, dictionary.privacy, dictionary.affiliateDisclosure]) {
      const text = fullText(page);
      for (const pattern of PLACEHOLDER_PATTERNS) {
        expect(pattern.test(text)).toBe(false);
      }
    }
  });
});
