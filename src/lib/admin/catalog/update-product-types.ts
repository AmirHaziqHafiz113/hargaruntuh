/**
 * State shape for the admin "Edit Product" actions (product fields, listing
 * URLs). Kept separate from update-product-actions.ts — see
 * product-lifecycle-types.ts's own doc for why a "use server" file cannot
 * export a plain constant.
 */

export interface UpdateProductActionState {
  status: "idle" | "ok" | "error";
  message?: string;
}

export const IDLE_UPDATE_PRODUCT_STATE: UpdateProductActionState = { status: "idle" };
