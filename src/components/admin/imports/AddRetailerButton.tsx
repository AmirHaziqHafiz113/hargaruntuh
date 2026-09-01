"use client";

import { useActionState, useState } from "react";

import { AdminModal } from "@/components/admin/ui/AdminModal";
import { addRetailerAction } from "@/lib/admin/retailers/actions";
import { IDLE_ADD_RETAILER_STATE } from "@/lib/admin/retailers/types";

interface AddRetailerFormProps {
  onClose: () => void;
}

/**
 * Two fields only (task Phase 1 scope): retailer name + root website URL.
 * No configuration/crawl-strategy fields — those are later phases. The URL
 * is never fetched, rendered as a link, or otherwise used client-side; it
 * is only ever submitted as plain form data to addRetailerAction, which
 * validates it server-side (src/operations/retailers/url.ts).
 *
 * Deliberately does NOT auto-close the modal the instant the action
 * reports "ok" (a prior version did, via a useEffect) — same "leave the
 * result visible, let the admin dismiss it" pattern every other admin
 * action panel in this codebase already uses (DiscoverSiteButton,
 * AddWatchUrlForm, FindDealPagesButton). Combined with addRetailerAction's
 * own refresh() call (see that file's doc for the root cause this fixes),
 * this means a newly-created retailer is guaranteed visible in the Sources
 * table by the time the admin closes this dialog — no page refresh hack
 * needed.
 */
function AddRetailerForm({ onClose }: AddRetailerFormProps) {
  const [state, formAction, isPending] = useActionState(addRetailerAction, IDLE_ADD_RETAILER_STATE);

  if (state.status === "ok") {
    return (
      <div className="space-y-4">
        <p className="text-sm font-semibold text-save-700">{state.message}</p>
        <div className="flex items-center justify-end pt-1">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600"
          >
            Done
          </button>
        </div>
      </div>
    );
  }

  return (
    <form action={formAction} className="space-y-4">
      <p className="text-xs text-ink-500">
        Add a retailer website. Product discovery will be configured in the next phase.
      </p>

      <div>
        <label htmlFor="retailer-name" className="mb-1 block text-xs font-medium text-ink-500">
          Retailer Name
        </label>
        <input
          id="retailer-name"
          name="name"
          type="text"
          required
          maxLength={200}
          placeholder="Harvey Norman Malaysia"
          className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
        />
      </div>

      <div>
        <label htmlFor="retailer-root-url" className="mb-1 block text-xs font-medium text-ink-500">
          Root Website URL
        </label>
        <input
          id="retailer-root-url"
          name="rootUrl"
          type="url"
          required
          maxLength={2048}
          placeholder="https://www.harveynorman.com.my/"
          className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
        />
      </div>

      {state.status === "error" ? <p className="text-sm text-danger-600">{state.message}</p> : null}

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-10 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
        >
          {isPending ? "Adding..." : "Add Retailer"}
        </button>
      </div>
    </form>
  );
}

/** The "Add Retailer" button + modal for /admin/sources. */
export function AddRetailerButton() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-9 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600"
      >
        Add Retailer
      </button>

      {open ? (
        <AdminModal title="Add Retailer" onClose={() => setOpen(false)} widthClassName="max-w-md">
          <AddRetailerForm onClose={() => setOpen(false)} />
        </AdminModal>
      ) : null}
    </>
  );
}
