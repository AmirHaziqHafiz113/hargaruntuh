import { describe, expect, it } from "vitest";

import { createFakeRepo } from "@/test-support/discovery-fake-repo";
import { applyTargetRecommendation, MAX_RECOMMENDED_PRIORITY } from "./recommendations";
import { target } from "@/test-support/discovery-fixtures";

describe("applyTargetRecommendation — the controlled interface for outside intelligence", () => {
  it("adds a validated new target as source 'intelligence' with a bounded priority", async () => {
    const repo = createFakeRepo();

    expect(await applyTargetRecommendation({ keyword: "Standing Desk", category: "home living", priority: 100 }, { repo })).toBe("added");
    expect(repo.state.targets[0]).toMatchObject({ keyword: "standing desk", category: "home_living", source: "intelligence", priority: MAX_RECOMMENDED_PRIORITY });
  });

  it("an existing target only gets a (capped) priority change; its enable switch and source are untouched", async () => {
    const repo = createFakeRepo({ targets: [target("ssd", "storage", { enabled: false, priority: 10 })] });

    expect(await applyTargetRecommendation({ keyword: "SSD", category: "storage", priority: 95 }, { repo })).toBe("reprioritised");
    expect(repo.state.targets[0]).toMatchObject({ enabled: false, source: "seed", priority: MAX_RECOMMENDED_PRIORITY });
  });

  it.each([{ keyword: "x; drop table", category: "ok_cat" }, { keyword: "fine", category: "!!" }, { keyword: "", category: "ok_cat" }])("rejects %j", async (input) => {
    const repo = createFakeRepo();

    expect(await applyTargetRecommendation(input, { repo })).toBe("invalid");
    expect(repo.state.targets).toHaveLength(0);
  });
});
