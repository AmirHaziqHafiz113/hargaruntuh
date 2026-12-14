import { describe, expect, it, vi } from "vitest";

import { buildCandidatePrompt, selectTargetWithAi } from "./ai-selector";
import { rankTargets } from "./scoring";
import { NOW, target } from "@/test-support/discovery-fixtures";

const targets = [target("ssd", "storage"), target("fan", "home_appliances"), target("webcam", "peripherals")];
const candidates = rankTargets({ targets, selections: [], clicksByListing: new Map(), now: NOW });
const okResponse = (body: unknown) => vi.fn(async (_input: unknown) => ({ status: "ok" as const, content: typeof body === "string" ? body : JSON.stringify(body), latencyMs: 5 }));

describe("selectTargetWithAi", () => {
  it("accepts a valid choice from the candidate list and keeps a concise reason", async () => {
    const id = candidates[1].target.id;
    const result = await selectTargetWithAi(candidates, [], { callModel: okResponse({ targetId: id, reason: "  Under-explored\nand relevant  ", strategy: "exploration" }) });

    expect(result).toEqual({ ok: true, targetId: id, reason: "Under-explored and relevant", strategy: "exploration" });
  });

  it("REJECTS a target outside the allowed pool (the AI cannot invent searches)", async () => {
    const result = await selectTargetWithAi(candidates, [], { callModel: okResponse({ targetId: "t-something-invented", reason: "x", strategy: "performance" }) });

    expect(result).toEqual({ ok: false, failure: "unknown_target" });
  });

  it.each([
    ["not json", "not json at all"],
    ["array", "[1,2]"],
    ["missing reason", JSON.stringify({ targetId: candidates[0].target.id, strategy: "performance" })],
    ["blank reason", JSON.stringify({ targetId: candidates[0].target.id, reason: "   ", strategy: "performance" })],
  ])("malformed output (%s) is rejected", async (_name, content) => {
    const result = await selectTargetWithAi(candidates, [], { callModel: okResponse(content) });

    expect(result).toEqual({ ok: false, failure: "malformed_response" });
  });

  it("an unknown strategy label is rejected", async () => {
    const result = await selectTargetWithAi(candidates, [], { callModel: okResponse({ targetId: candidates[0].target.id, reason: "x", strategy: "gamble" }) });

    expect(result).toEqual({ ok: false, failure: "invalid_strategy" });
  });

  it.each(["timeout", "network_error", "rate_limited", "http_error", "invalid_response", "not_configured"] as const)("DeepSeek status %s -> ai_call_failed", async (status) => {
    const result = await selectTargetWithAi(candidates, [], { callModel: vi.fn(async () => ({ status, latencyMs: 1 })) });

    expect(result).toEqual({ ok: false, failure: "ai_call_failed" });
  });

  it("a thrown call is contained", async () => {
    const result = await selectTargetWithAi(candidates, [], { callModel: vi.fn(async () => { throw new Error("boom"); }) });

    expect(result).toEqual({ ok: false, failure: "ai_call_failed" });
  });

  it("makes exactly ONE model call with ONE compact prompt (never per candidate) under the discovery operation name", async () => {
    const callModel = okResponse({ targetId: candidates[0].target.id, reason: "x", strategy: "performance" });

    await selectTargetWithAi(candidates, [{ keyword: "power bank", category: "power_charging" }], { callModel });

    expect(callModel).toHaveBeenCalledTimes(1);
    expect(callModel.mock.calls[0][0]).toMatchObject({ operation: "discovery_target_selection" });
  });

  it("the prompt carries candidates, metrics and recent searches — and no secrets/internal prompts", () => {
    const prompt = buildCandidatePrompt(candidates, [{ keyword: "power bank", category: "power_charging" }]);
    const parsed = JSON.parse(prompt);

    expect(parsed.candidates).toHaveLength(3);
    expect(parsed.candidates[0]).toHaveProperty("components.exploration");
    expect(parsed.candidates[0]).toHaveProperty("history.activatedDeals");
    expect(parsed.recentSearches).toEqual([{ keyword: "power bank", category: "power_charging" }]);
  });

  it("an empty candidate list never calls the model", async () => {
    const callModel = okResponse({});

    expect(await selectTargetWithAi([], [], { callModel })).toEqual({ ok: false, failure: "unknown_target" });
    expect(callModel).not.toHaveBeenCalled();
  });
});
