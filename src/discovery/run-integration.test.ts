import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeRepo } from "@/test-support/discovery-fake-repo";
import { recordScheduledOutcome, resolveScheduledSelection } from "./run-integration";
import { NOW, target } from "@/test-support/discovery-fixtures";
import type { DiscoverySelection } from "./types";

const t = target("ssd", "storage");
const planned = (overrides: Partial<DiscoverySelection> = {}): DiscoverySelection => ({
  id: "sel-1",
  targetId: t.id,
  keyword: "ssd",
  category: "storage",
  status: "planned",
  mode: "ai",
  reason: "r",
  strategy: "exploration",
  deterministicScore: 1,
  ranking: [],
  plannedAt: NOW.toISOString(),
  consumedAt: null,
  importRunId: null,
  outcome: null,
  ...overrides,
});

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("resolveScheduledSelection — keyword precedence rule 2 and its fallbacks to rule 3", () => {
  it("uses the planned target", async () => {
    const repo = createFakeRepo({ targets: [t], selections: [planned()] });

    expect(await resolveScheduledSelection({ repo })).toEqual({ selectionId: "sel-1", keyword: "ssd", category: "storage", mode: "ai" });
  });

  it("nothing planned -> null (caller falls back to APIFY_SEARCH_KEYWORD)", async () => {
    expect(await resolveScheduledSelection({ repo: createFakeRepo({ targets: [t] }) })).toBeNull();
  });

  it("the planned target was disabled -> null", async () => {
    expect(await resolveScheduledSelection({ repo: createFakeRepo({ targets: [{ ...t, enabled: false }], selections: [planned()] }) })).toBeNull();
  });

  it("an invalid stored keyword never reaches Apify -> null", async () => {
    expect(await resolveScheduledSelection({ repo: createFakeRepo({ targets: [t], selections: [planned({ keyword: "ssd; rm -rf /" })] }) })).toBeNull();
  });

  it("storage error / missing tables -> null, never throws", async () => {
    const repo = createFakeRepo();

    repo.loadPlannedSelection = vi.fn(async () => "error" as const);

    expect(await resolveScheduledSelection({ repo })).toBeNull();

    repo.loadPlannedSelection = vi.fn(async () => { throw new Error("boom"); });

    expect(await resolveScheduledSelection({ repo })).toBeNull();
  });

  it("the DISCOVERY_ENGINE_DISABLED kill switch ignores the plan without reading it", async () => {
    const repo = createFakeRepo({ targets: [t], selections: [planned()] });
    const spy = vi.spyOn(repo, "loadPlannedSelection");

    expect(await resolveScheduledSelection({ repo, env: { DISCOVERY_ENGINE_DISABLED: "true" } })).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("recordScheduledOutcome — the feedback write", () => {
  const report = { result: "activated", activated: 1, counts: { persisted: 1, eligible: 1, weakOrRejected: 0, insufficientMarketEvidence: 0, alreadyActive: 0, deferredBudgetUpfront: 0, deferredBudgetMidRun: 0, aiUnavailable: 0, failed: 0 } };

  it("consumes the planned selection with its outcome and the import run id (so a one-time override applies once)", async () => {
    const repo = createFakeRepo({ targets: [t], selections: [planned({ mode: "manual" })] });

    expect(await recordScheduledOutcome({ selectionId: "sel-1" }, { persistedListingIds: ["l1"], report, importRunId: "run-9" }, { repo })).toBe(true);
    expect(repo.state.selections[0]).toMatchObject({ status: "consumed", importRunId: "run-9", outcome: { kind: "evaluated", activated: 1, listingIds: ["l1"] } });
    expect(await resolveScheduledSelection({ repo })).toBeNull();
  });

  it("is conditional: a second finisher or a superseded selection records nothing", async () => {
    const repo = createFakeRepo({ targets: [t], selections: [planned({ status: "superseded" })] });

    expect(await recordScheduledOutcome({ selectionId: "sel-1" }, { persistedListingIds: [], report, importRunId: "run-9" }, { repo })).toBe(false);
  });

  it("an unusable report is recorded as an operational outcome (no penalty), never a thrown error", async () => {
    const repo = createFakeRepo({ targets: [t], selections: [planned()] });

    await recordScheduledOutcome({ selectionId: "sel-1" }, { persistedListingIds: ["l1"], report: undefined, importRunId: "run-9" }, { repo });

    expect(repo.state.selections[0].outcome).toMatchObject({ kind: "operational" });
  });
});
