import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeRepo } from "@/test-support/discovery-fake-repo";
import { planNextDiscoveryTarget } from "./planner";
import { ACTIVATED, consumed, NOW, target } from "@/test-support/discovery-fixtures";

const pool = [target("power bank", "power_charging"), target("ssd", "storage"), target("fan", "home_appliances")];
const aiPick = (id: string) => vi.fn(async () => ({ ok: true as const, targetId: id, reason: "Strong recent performance.", strategy: "performance" as const }));

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("planNextDiscoveryTarget", () => {
  it("AI valid choice: planned as AI-selected with the AI's reason and strategy, and the ranking snapshot stored", async () => {
    const repo = createFakeRepo({ targets: pool });
    const result = await planNextDiscoveryTarget(NOW, { repo, ai: aiPick(pool[2].id) });

    expect(result).toMatchObject({ status: "planned", mode: "ai", keyword: "fan" });
    expect(repo.state.inserted[0]).toMatchObject({ targetId: pool[2].id, mode: "ai", strategy: "performance", reason: "Strong recent performance." });
    expect(repo.state.inserted[0].ranking.length).toBeGreaterThan(0);
    expect(repo.state.inserted[0].deterministicScore).toEqual(expect.any(Number));
  });

  it("AI returning a target outside the candidates is NOT used: deterministic leader is planned", async () => {
    const repo = createFakeRepo({ targets: pool });
    const ai = vi.fn(async () => ({ ok: true as const, targetId: "t-invented", reason: "x", strategy: "exploration" as const }));
    const result = await planNextDiscoveryTarget(NOW, { repo, ai });

    expect(result).toMatchObject({ status: "planned", mode: "deterministic", aiFailure: "unknown_target" });
    expect(repo.state.inserted[0].targetId).not.toBe("t-invented");
  });

  it.each(["ai_call_failed", "malformed_response", "invalid_strategy", "unknown_target"] as const)("AI failure %s falls back to the deterministic leader — planning never fails because AI did", async (failure) => {
    const repo = createFakeRepo({ targets: pool });
    const result = await planNextDiscoveryTarget(NOW, { repo, ai: vi.fn(async () => ({ ok: false as const, failure })) });

    expect(result).toMatchObject({ status: "planned", mode: "deterministic", aiFailure: failure });
    expect(repo.state.inserted[0].mode).toBe("deterministic");
    expect(repo.state.inserted[0].reason).toContain(failure);
  });

  it("AI not affordable (budget/envelope): AI is never called and the deterministic leader is planned", async () => {
    const repo = createFakeRepo({ targets: pool });
    const ai = aiPick(pool[0].id);
    const result = await planNextDiscoveryTarget(NOW, { repo, ai, canUseAi: () => false });

    expect(ai).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: "planned", mode: "deterministic", aiFailure: "ai_not_available" });
  });

  it("the deterministic leader is the top-ranked ENABLED target", async () => {
    const repo = createFakeRepo({ targets: [target("ssd", "storage", { enabled: false, priority: 100 }), ...pool.slice(0, 1), target("fan", "home_appliances", { priority: 90 })] });

    await planNextDiscoveryTarget(NOW, { repo, canUseAi: () => false });

    expect(repo.state.inserted[0].keyword).toBe("fan");
  });

  it("a DISABLED target is never selected, even if the AI asks for it", async () => {
    const disabled = target("ssd", "storage", { enabled: false });
    const repo = createFakeRepo({ targets: [disabled, pool[0]] });
    const result = await planNextDiscoveryTarget(NOW, { repo, ai: aiPick(disabled.id) });

    expect(repo.state.inserted[0].targetId).toBe(pool[0].id);
    expect(result).toMatchObject({ status: "planned", mode: "deterministic" });
  });

  it("only ONE decision per plan: an already planned target is kept (no AI call, no insert)", async () => {
    const repo = createFakeRepo({ targets: pool });
    const ai = aiPick(pool[0].id);

    await planNextDiscoveryTarget(NOW, { repo, ai });
    const second = await planNextDiscoveryTarget(NOW, { repo, ai });

    expect(second).toEqual({ status: "already_planned" });
    expect(ai).toHaveBeenCalledTimes(1);
    expect(repo.state.inserted).toHaveLength(1);
  });

  it("a planned target that was disabled afterwards is retired and replaced", async () => {
    const repo = createFakeRepo({ targets: pool });

    await planNextDiscoveryTarget(NOW, { repo, canUseAi: () => false });
    const plannedKeyword = repo.state.inserted[0].keyword;
    await repo.updateTarget(repo.state.inserted[0].targetId!, { enabled: false });

    const result = await planNextDiscoveryTarget(NOW, { repo, canUseAi: () => false });

    expect(result).toMatchObject({ status: "replanned_after_disable" });
    expect(repo.state.inserted[1].keyword).not.toBe(plannedKeyword);
    expect(repo.state.selections.filter((selection) => selection.status === "planned")).toHaveLength(1);
  });

  it("losing the race for the single planned slot is reported, not an error", async () => {
    const repo = createFakeRepo({ targets: pool });
    const original = repo.insertPlannedSelection;

    repo.insertPlannedSelection = vi.fn(async () => "conflict" as const);

    expect(await planNextDiscoveryTarget(NOW, { repo, canUseAi: () => false })).toEqual({ status: "already_planned" });
    repo.insertPlannedSelection = original;
  });

  it("an empty pool is seeded with the curated defaults", async () => {
    const repo = createFakeRepo({ targets: [] });
    const result = await planNextDiscoveryTarget(NOW, { repo, canUseAi: () => false });

    expect(repo.state.seeded).toBe(1);
    expect(result).toEqual({ status: "no_targets" }); // the fake's seed does not add rows
  });

  it("unavailable storage degrades to 'unavailable' without throwing", async () => {
    const repo = createFakeRepo({ targets: pool });

    repo.loadTargets = vi.fn(async () => null);

    expect(await planNextDiscoveryTarget(NOW, { repo })).toEqual({ status: "unavailable" });
  });

  it("learning feeds planning: a target with a strong activation history leads when its cooldown is over", async () => {
    const proven = pool[0];
    const lastWeek = ["audio", "gaming", "sports", "kitchen", "footwear", "wearables", "storage_x"].map((c, i) => consumed(target(`f${i}`, c), i + 1));
    const repo = createFakeRepo({ targets: [proven, pool[1]], selections: [...[10, 17, 24, 31, 38, 45].map((d) => consumed(proven, d, ACTIVATED)), ...lastWeek] });

    await planNextDiscoveryTarget(NOW, { repo, canUseAi: () => false });

    expect(repo.state.inserted[0].keyword).toBe("power bank");
  });
});
