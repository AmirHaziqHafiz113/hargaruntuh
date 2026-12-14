import { beforeEach, describe, expect, it, vi } from "vitest";

const { callDeepSeekChatJSON } = vi.hoisted(() => ({ callDeepSeekChatJSON: vi.fn() }));

vi.mock("@/ai/deepseek/client", () => ({ callDeepSeekChatJSON }));

import { runWithRequestMeter } from "@/lib/observability/request-meter";

import { IDENTITY_AI_MAX_CALLS_PER_INVOCATION, IDENTITY_AI_REQUEST_COST, resolveAmbiguousCanonicalIdentityWithAI } from "./ai-identity-match";

const A = { title: "Razer Barracuda X Wireless Gaming Headset", brand: "razer", modelTokens: ["barracuda"] };
const B = { title: "Razer Barracuda X Wireless Headset", brand: "razer", modelTokens: ["barracuda"] };

beforeEach(() => {
  vi.clearAllMocks();
  callDeepSeekChatJSON.mockResolvedValue({ status: "ok", content: JSON.stringify({ outcome: "DIFFERENT_PRODUCT", reason: "x" }), latencyMs: 1 });
});

describe("identity AI on a metered (Workers Free) invocation", () => {
  it("is unchanged outside a metered scope", async () => {
    expect(await resolveAmbiguousCanonicalIdentityWithAI(A, B)).toBe("DIFFERENT_PRODUCT");
    expect(callDeepSeekChatJSON).toHaveBeenCalledTimes(1);
  });

  it("is unchanged inside an UNARMED scope (other sources are not under the envelope)", async () => {
    await runWithRequestMeter(1, async () => {
      expect(await resolveAmbiguousCanonicalIdentityWithAI(A, B)).toBe("DIFFERENT_PRODUCT");
    });
  });

  it("runs while the mandatory reserve stays intact", async () => {
    await runWithRequestMeter(20, async (meter) => {
      meter.arm();
      meter.setMandatoryReserve(10);

      expect(await resolveAmbiguousCanonicalIdentityWithAI(A, B)).toBe("DIFFERENT_PRODUCT");
    });

    expect(callDeepSeekChatJSON).toHaveBeenCalledTimes(1);
  });

  it("is REFUSED (UNAVAILABLE — the resolver then creates a new product, fail closed) and makes ZERO requests when it would eat the reserve", async () => {
    await runWithRequestMeter(12, async (meter) => {
      meter.arm();
      meter.setMandatoryReserve(12 - IDENTITY_AI_REQUEST_COST + 1);

      expect(await resolveAmbiguousCanonicalIdentityWithAI(A, B)).toBe("UNAVAILABLE");
    });

    expect(callDeepSeekChatJSON).not.toHaveBeenCalled();
  });

  it("is capped per invocation, however much capacity is left", async () => {
    await runWithRequestMeter(500, async (meter) => {
      meter.arm();

      const outcomes = [];

      for (let i = 0; i < IDENTITY_AI_MAX_CALLS_PER_INVOCATION + 2; i += 1) {
        outcomes.push(await resolveAmbiguousCanonicalIdentityWithAI(A, B));
      }

      expect(outcomes.filter((outcome) => outcome === "UNAVAILABLE")).toHaveLength(2);
    });

    expect(callDeepSeekChatJSON).toHaveBeenCalledTimes(IDENTITY_AI_MAX_CALLS_PER_INVOCATION);
  });
});
