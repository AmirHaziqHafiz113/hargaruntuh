import { describe, expect, it } from "vitest";

import { classifyDeviceType, isLikelyBotUserAgent, isPrefetchRequest } from "./device";

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const ANDROID_PHONE_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";
const IPAD_UA = "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/604.1";
const DESKTOP_MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const DESKTOP_WINDOWS_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

describe("classifyDeviceType (J)", () => {
  it("classifies an iPhone UA as mobile", () => {
    expect(classifyDeviceType(IPHONE_UA)).toBe("mobile");
  });

  it("classifies an Android phone UA as mobile", () => {
    expect(classifyDeviceType(ANDROID_PHONE_UA)).toBe("mobile");
  });

  it("classifies an iPad UA as tablet, not mobile", () => {
    expect(classifyDeviceType(IPAD_UA)).toBe("tablet");
  });

  it("classifies a desktop Mac UA as desktop", () => {
    expect(classifyDeviceType(DESKTOP_MAC_UA)).toBe("desktop");
  });

  it("classifies a desktop Windows UA as desktop", () => {
    expect(classifyDeviceType(DESKTOP_WINDOWS_UA)).toBe("desktop");
  });

  it("classifies a missing/empty User-Agent as other", () => {
    expect(classifyDeviceType(null)).toBe("other");
    expect(classifyDeviceType("")).toBe("other");
    expect(classifyDeviceType("   ")).toBe("other");
  });

  it("classifies an unrecognizable UA as other", () => {
    expect(classifyDeviceType("SomeExoticClient/1.0")).toBe("other");
  });
});

describe("isLikelyBotUserAgent", () => {
  it("recognizes common crawler/bot substrings", () => {
    expect(isLikelyBotUserAgent("Googlebot/2.1")).toBe(true);
    expect(isLikelyBotUserAgent("Mozilla/5.0 (compatible; bingbot/2.0)")).toBe(true);
    expect(isLikelyBotUserAgent("curl/8.4.0")).toBe(true);
    expect(isLikelyBotUserAgent("python-requests/2.31.0")).toBe(true);
  });

  it("recognizes social link-preview unfurl bots", () => {
    expect(isLikelyBotUserAgent("facebookexternalhit/1.1")).toBe(true);
    expect(isLikelyBotUserAgent("Slackbot-LinkExpanding 1.0")).toBe(true);
    expect(isLikelyBotUserAgent("Twitterbot/1.0")).toBe(true);
    expect(isLikelyBotUserAgent("TelegramBot (like TwitterBot)")).toBe(true);
    expect(isLikelyBotUserAgent("WhatsApp/2.23")).toBe(true);
  });

  it("does not flag a normal browser UA", () => {
    expect(isLikelyBotUserAgent(IPHONE_UA)).toBe(false);
    expect(isLikelyBotUserAgent(DESKTOP_MAC_UA)).toBe(false);
  });

  it("does not flag a missing User-Agent as a bot on its own", () => {
    expect(isLikelyBotUserAgent(null)).toBe(false);
  });
});

describe("isPrefetchRequest (K)", () => {
  function headers(values: Record<string, string>) {
    return { get: (name: string) => values[name.toLowerCase()] ?? null };
  }

  it("recognizes the standardized Sec-Purpose: prefetch header", () => {
    expect(isPrefetchRequest(headers({ "sec-purpose": "prefetch" }))).toBe(true);
  });

  it("recognizes Sec-Purpose: prefetch;prerender", () => {
    expect(isPrefetchRequest(headers({ "sec-purpose": "prefetch;prerender" }))).toBe(true);
  });

  it("recognizes the legacy Purpose: prefetch header", () => {
    expect(isPrefetchRequest(headers({ purpose: "prefetch" }))).toBe(true);
  });

  it("recognizes X-Purpose: preview", () => {
    expect(isPrefetchRequest(headers({ "x-purpose": "preview" }))).toBe(true);
  });

  it("is false for a normal navigation request with no purpose headers", () => {
    expect(isPrefetchRequest(headers({}))).toBe(false);
  });
});
