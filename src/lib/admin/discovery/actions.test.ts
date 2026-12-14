import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeRepo } from "@/test-support/discovery-fake-repo";
import { NOW, target } from "@/test-support/discovery-fixtures";

const { requireAdminMock, revalidatePathMock, holder } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(async () => ({ id: "admin" })),
  revalidatePathMock: vi.fn(),
  holder: { repo: null as unknown as ReturnType<typeof import("@/test-support/discovery-fake-repo").createFakeRepo> },
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock }));
vi.mock("@/discovery/repository", () => ({
  updateTarget: (...args: Parameters<typeof holder.repo.updateTarget>) => holder.repo.updateTarget(...args),
  supersedePlanned: (...args: Parameters<typeof holder.repo.supersedePlanned>) => holder.repo.supersedePlanned(...args),
  loadTargetById: (...args: Parameters<typeof holder.repo.loadTargetById>) => holder.repo.loadTargetById(...args),
  insertPlannedSelection: (...args: Parameters<typeof holder.repo.insertPlannedSelection>) => holder.repo.insertPlannedSelection(...args),
}));

import { setNextTargetAction, setTargetEnabledAction, setTargetPriorityAction } from "./actions";

const UUID = "11111111-1111-4111-8111-111111111111";
const form = (fields: Record<string, string>) => {
  const data = new FormData();

  for (const [key, value] of Object.entries(fields)) data.set(key, value);

  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
  holder.repo = createFakeRepo({ targets: [target("ssd", "storage", { id: UUID }), target("fan", "home_appliances", { id: "22222222-2222-4222-8222-222222222222" })] });
});

describe("admin discovery actions", () => {
  it("every action requires an admin first", async () => {
    requireAdminMock.mockRejectedValueOnce(new Error("redirect"));

    await expect(setTargetPriorityAction(form({ targetId: UUID, priority: "10" }))).rejects.toThrow("redirect");
    expect(holder.repo.state.targets[0].priority).toBe(50);
  });

  it("disabling a target retires it if it is the planned one (a disabled target can never be searched)", async () => {
    await setNextTargetAction(form({ targetId: UUID }));
    expect(holder.repo.state.selections.filter((s) => s.status === "planned")).toHaveLength(1);

    await setTargetEnabledAction(form({ targetId: UUID, enabled: "false" }));

    expect(holder.repo.state.targets[0].enabled).toBe(false);
    expect(holder.repo.state.selections.filter((s) => s.status === "planned")).toHaveLength(0);
  });

  it("priority accepts integers 0..100 only", async () => {
    await setTargetPriorityAction(form({ targetId: UUID, priority: "80" }));
    expect(holder.repo.state.targets[0].priority).toBe(80);

    for (const bad of ["101", "-1", "5.5", "abc", ""]) {
      await setTargetPriorityAction(form({ targetId: UUID, priority: bad }));
    }

    expect(holder.repo.state.targets[0].priority).toBe(80);
  });

  it("'search next' plans the target as a ONE-TIME manual selection, replacing whatever was planned", async () => {
    await setNextTargetAction(form({ targetId: UUID }));

    const planned = holder.repo.state.selections.filter((s) => s.status === "planned");

    expect(planned).toHaveLength(1);
    expect(planned[0]).toMatchObject({ keyword: "ssd", mode: "manual" });

    await setNextTargetAction(form({ targetId: "22222222-2222-4222-8222-222222222222" }));

    expect(holder.repo.state.selections.filter((s) => s.status === "planned")).toHaveLength(1);
    expect(holder.repo.state.selections.find((s) => s.status === "planned")).toMatchObject({ keyword: "fan" });
    expect(holder.repo.state.selections.filter((s) => s.status === "superseded")).toHaveLength(1);
  });

  it("a disabled or unknown target cannot be chosen as next", async () => {
    await setTargetEnabledAction(form({ targetId: UUID, enabled: "false" }));
    await setNextTargetAction(form({ targetId: UUID }));
    await setNextTargetAction(form({ targetId: "33333333-3333-4333-8333-333333333333" }));
    await setNextTargetAction(form({ targetId: "not-a-uuid" }));

    expect(holder.repo.state.selections).toHaveLength(0);
    expect(NOW).toBeInstanceOf(Date);
  });
});
