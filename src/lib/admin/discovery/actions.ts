"use server";

/**
 * Admin controls for the Smart Discovery Engine: enable/disable a target, adjust its priority, and choose the
 * NEXT target. Each action is its own entry point and calls requireAdmin() first (the page gate is not relied on).
 *
 * "Choose next" is a one-time override: it retires whatever is planned and plans the chosen target as a
 * `manual` selection. The scheduled run that consumes it records its outcome, so the override applies once.
 * Disabling a target also retires it if it is the planned one, so a disabled target can never be searched.
 * None of this touches deals, listings or verification.
 */

import { revalidatePath } from "next/cache";

import { insertPlannedSelection, loadTargetById, supersedePlanned, updateTarget } from "@/discovery/repository";
import { isValidUuid } from "@/lib/admin/imports/validation";
import { requireAdmin } from "@/lib/auth/admin";

function refresh(): void {
  revalidatePath("/admin/discovery");
}

function idFrom(formData: FormData): string | null {
  const id = formData.get("targetId");

  return typeof id === "string" && isValidUuid(id) ? id : null;
}

export async function setTargetEnabledAction(formData: FormData): Promise<void> {
  await requireAdmin();

  const id = idFrom(formData);
  const enabled = formData.get("enabled") === "true";

  if (!id) {
    return;
  }

  if (await updateTarget(id, { enabled }) && !enabled) {
    await supersedePlanned(id);
  }

  refresh();
}

export async function setTargetPriorityAction(formData: FormData): Promise<void> {
  await requireAdmin();

  const id = idFrom(formData);
  const rawPriority = formData.get("priority");
  // An empty field must not become 0 (Number("") === 0): require a real, non-blank integer.
  const priority = typeof rawPriority === "string" && rawPriority.trim() !== "" ? Number(rawPriority) : Number.NaN;

  if (!id || !Number.isInteger(priority) || priority < 0 || priority > 100) {
    return;
  }

  await updateTarget(id, { priority });
  refresh();
}

export async function setNextTargetAction(formData: FormData): Promise<void> {
  await requireAdmin();

  const id = idFrom(formData);

  if (!id) {
    return;
  }

  const target = await loadTargetById(id);

  if (!target || !target.enabled) {
    return;
  }

  if (await supersedePlanned()) {
    await insertPlannedSelection({
      targetId: target.id,
      keyword: target.keyword,
      category: target.category,
      mode: "manual",
      reason: "Chosen by an admin (one-time override).",
      strategy: null,
      deterministicScore: null,
      ranking: [],
    });
  }

  refresh();
}
