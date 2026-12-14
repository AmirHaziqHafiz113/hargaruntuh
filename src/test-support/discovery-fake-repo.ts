import type { DiscoverySelection, DiscoveryTarget } from "@/discovery/types";
import type { NewSelection } from "@/discovery/repository";

/** In-memory stand-in for ./repository, mirroring its contract (incl. the single-planned-slot rule). */
export function createFakeRepo(seed: { targets?: DiscoveryTarget[]; selections?: DiscoverySelection[] } = {}) {
  const state = { targets: [...(seed.targets ?? [])], selections: [...(seed.selections ?? [])], seeded: 0, inserted: [] as NewSelection[] };
  let id = 0;

  const repo = {
    state,
    loadTargets: async () => [...state.targets],
    seedTargets: async () => {
      state.seeded += 1;

      return true;
    },
    loadSelectionsSince: async () => [...state.selections],
    loadPlannedSelection: async () => {
      const planned = state.selections.find((selection) => selection.status === "planned");

      if (!planned) return null;

      const target = state.targets.find((candidate) => candidate.id === planned.targetId);

      return { selection: planned, targetEnabled: target ? target.enabled : true };
    },
    loadClicksByListing: async () => new Map<string, number>(),
    loadDealScores: async () => new Map<string, number>(),
    insertPlannedSelection: async (selection: NewSelection) => {
      if (state.selections.some((existing) => existing.status === "planned")) return "conflict" as const;

      id += 1;
      state.inserted.push(selection);
      state.selections.unshift({
        id: `new-${id}`,
        targetId: selection.targetId,
        keyword: selection.keyword,
        category: selection.category,
        status: "planned",
        mode: selection.mode,
        reason: selection.reason,
        strategy: selection.strategy,
        deterministicScore: selection.deterministicScore,
        ranking: selection.ranking,
        plannedAt: new Date().toISOString(),
        consumedAt: null,
        importRunId: null,
        outcome: null,
      });

      return "inserted" as const;
    },
    supersedePlanned: async (onlyTargetId?: string) => {
      for (const selection of state.selections) {
        if (selection.status === "planned" && (!onlyTargetId || selection.targetId === onlyTargetId)) selection.status = "superseded";
      }

      return true;
    },
    consumeSelection: async (selectionId: string, update: { importRunId: string; outcome: DiscoverySelection["outcome"] }) => {
      const selection = state.selections.find((candidate) => candidate.id === selectionId && candidate.status === "planned");

      if (!selection) return false;

      selection.status = "consumed";
      selection.importRunId = update.importRunId;
      selection.outcome = update.outcome;
      selection.consumedAt = new Date().toISOString();

      return true;
    },
    updateTarget: async (targetId: string, patch: { enabled?: boolean; priority?: number }) => {
      const found = state.targets.find((candidate) => candidate.id === targetId);

      if (!found) return false;

      Object.assign(found, patch);

      return true;
    },
    loadTargetById: async (targetId: string) => state.targets.find((candidate) => candidate.id === targetId) ?? null,
    addTarget: async (input: { keyword: string; category: string; priority?: number; source: DiscoveryTarget["source"] }) => {
      if (state.targets.some((candidate) => candidate.keyword === input.keyword)) return "exists" as const;

      state.targets.push({ id: `t-${input.keyword}`, keyword: input.keyword, category: input.category, enabled: true, priority: input.priority ?? 50, explorationWeight: 1, source: input.source, createdAt: "", updatedAt: "" });

      return "added" as const;
    },
  };

  return repo as unknown as typeof import("@/discovery/repository") & { state: typeof state };
}
