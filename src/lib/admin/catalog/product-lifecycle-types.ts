/**
 * State shape for the admin product lifecycle actions (Hide/Unhide/Archive/
 * Restore). Kept separate from product-lifecycle-actions.ts because a
 * "use server" file may only export async functions — a plain constant
 * export (like IDLE_PRODUCT_LIFECYCLE_STATE) fails this project's RSC build
 * otherwise. Mirrors the same split already established by
 * category-reconciliation-types.ts / category-reconciliation-actions.ts.
 */

export interface ProductLifecycleActionState {
  status: "idle" | "ok" | "error";
  message?: string;
}

export const IDLE_PRODUCT_LIFECYCLE_STATE: ProductLifecycleActionState = { status: "idle" };
