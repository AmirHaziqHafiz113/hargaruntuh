"use client";

import { useActionState } from "react";

import {
  archiveProductAction,
  hideProductAction,
  restoreProductAction,
  unhideProductAction,
} from "@/lib/admin/catalog/product-lifecycle-actions";
import { IDLE_PRODUCT_LIFECYCLE_STATE } from "@/lib/admin/catalog/product-lifecycle-types";
import type { ProductStatus } from "@/lib/admin/catalog/types";

interface AdminProductLifecycleActionsProps {
  productId: string;
  status: ProductStatus;
}

const BUTTON_CLASS =
  "inline-flex h-7 items-center justify-center rounded-md border border-line px-2 text-[11px] font-semibold text-ink-700 hover:bg-canvas disabled:opacity-50";
const DANGER_BUTTON_CLASS =
  "inline-flex h-7 items-center justify-center rounded-md border border-danger-300 px-2 text-[11px] font-semibold text-danger-700 hover:bg-danger-50 disabled:opacity-50";

/**
 * Compact per-row lifecycle controls for the admin products table — only
 * ever mutates `products.status` (see product-lifecycle-actions.ts). Shows
 * exactly the actions valid from the row's CURRENT status, never a disabled
 * button for an action that would always be refused server-side anyway.
 */
export function AdminProductLifecycleActions({ productId, status }: AdminProductLifecycleActionsProps) {
  const [hideState, hideAction, isHiding] = useActionState(hideProductAction.bind(null, productId), IDLE_PRODUCT_LIFECYCLE_STATE);
  const [unhideState, unhideAction, isUnhiding] = useActionState(unhideProductAction.bind(null, productId), IDLE_PRODUCT_LIFECYCLE_STATE);
  const [archiveState, archiveAction, isArchiving] = useActionState(archiveProductAction.bind(null, productId), IDLE_PRODUCT_LIFECYCLE_STATE);
  const [restoreState, restoreAction, isRestoring] = useActionState(restoreProductAction.bind(null, productId), IDLE_PRODUCT_LIFECYCLE_STATE);

  const errorMessage =
    (hideState.status === "error" && hideState.message) ||
    (unhideState.status === "error" && unhideState.message) ||
    (archiveState.status === "error" && archiveState.message) ||
    (restoreState.status === "error" && restoreState.message) ||
    null;

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap justify-end gap-1">
        {status === "active" ? (
          <form action={hideAction}>
            <button type="submit" disabled={isHiding} className={BUTTON_CLASS}>
              {isHiding ? "Hiding..." : "Hide"}
            </button>
          </form>
        ) : null}

        {status === "hidden" ? (
          <form action={unhideAction}>
            <button type="submit" disabled={isUnhiding} className={BUTTON_CLASS}>
              {isUnhiding ? "Unhiding..." : "Unhide"}
            </button>
          </form>
        ) : null}

        {status === "active" || status === "hidden" ? (
          <form action={archiveAction} onSubmit={(event) => {
            if (!window.confirm("Archive this product? It will be removed from the admin's normal product view (still restorable via the Archived filter) and hidden from every public page.")) {
              event.preventDefault();
            }
          }}>
            <button type="submit" disabled={isArchiving} className={DANGER_BUTTON_CLASS}>
              {isArchiving ? "Archiving..." : "Archive"}
            </button>
          </form>
        ) : null}

        {status === "archived" ? (
          <form action={restoreAction}>
            <button type="submit" disabled={isRestoring} className={BUTTON_CLASS}>
              {isRestoring ? "Restoring..." : "Restore"}
            </button>
          </form>
        ) : null}
      </div>

      {errorMessage ? <p className="max-w-40 text-right text-[11px] text-danger-600">{errorMessage}</p> : null}
    </div>
  );
}
