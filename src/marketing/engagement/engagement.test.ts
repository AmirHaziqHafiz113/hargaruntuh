import { describe, expect, it } from "vitest";

import { computeEconomics } from "../economics";
import { makeFacts, NOW, URL_X } from "../test-helpers";
import { classifyInteraction, guardReply, isEngagementReplyPublishingEnabled, proposeReply, publishReply } from "./index";

const facts = makeFacts();
const claim = { currentPrice: 899, economics: computeEconomics(facts, NOW), rrpAvailable: false, popularSupported: false, destinationUrl: URL_X, platform: "x" as const };
const interaction = (text: string) => ({ platform: "x" as const, id: "1", authorHandle: "a", text, inReplyToPostId: null, receivedAt: NOW.toISOString() });

describe("engagement foundation (preview only)", () => {
  it("classifies deterministically; spam and complaints win", () => {
    expect(classifyInteraction("how much is this?")).toBe("price_question");
    expect(classifyInteraction("is it in stock?")).toBe("availability_question");
    expect(classifyInteraction("where to buy")).toBe("where_to_buy");
    expect(classifyInteraction("this is a scam, I want a refund")).toBe("complaint");
    expect(classifyInteraction("dm me for crypto https://x.y")).toBe("spam");
  });

  it("proposes guarded replies from verified facts only; never answers spam/complaints", () => {
    const price = proposeReply(interaction("how much?"), { productName: facts.productName, destinationUrl: URL_X, claim });

    expect(price.status).toBe("proposed");
    expect(price.status === "proposed" && price.text).toContain("RM899");
    expect(proposeReply(interaction("scam!"), { productName: "x", destinationUrl: URL_X, claim }).status).toBe("no_reply");
    expect(proposeReply(interaction("how much?"), null).status).toBe("no_reply");
  });

  it("the guard blocks invented figures and guarantees", () => {
    expect(guardReply(`It is RM500 for sure, guaranteed ${URL_X}`, claim).approved).toBe(false);
  });

  it("publishing replies is disabled", async () => {
    expect(isEngagementReplyPublishingEnabled()).toBe(false);
    expect((await publishReply()).status).toBe("disabled");
  });
});
